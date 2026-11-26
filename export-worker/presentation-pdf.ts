import { mkdtemp, open, rm } from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";

import sharp from "sharp";

import { MAX_PDF_PRESENTATION_BYTES } from "../lib/board/presentations";
import { PdfJobError } from "./contract";
import { MAX_SLIDE_IMAGE_BYTES, MAX_SLIDE_IMAGE_EDGE } from "./presentation-contract";
import { runPresentationTool } from "./presentation-tools";

const MAX_RASTER_BYTES = 12 * 1024 * 1024;

export function invalidPresentation(): PdfJobError {
  return new PdfJobError(400, "INVALID_PRESENTATION", "Не удалось прочитать слайды. Проверьте, что файл открывается и не защищён паролем.");
}

export function hasPdfHeader(prefix: Buffer): boolean {
  return prefix.subarray(0, 1024).includes(Buffer.from("%PDF-"));
}

export async function pdfPresentationPageCount(
  filename: string, directory: string, signal: AbortSignal, limit: number,
): Promise<number> {
  const info = await runPresentationTool(process.env.PRESENTATION_PDFINFO ?? "pdfinfo", [filename], directory, signal, 64 * 1024);
  const count = Number(/^Pages:\s+(\d+)\s*$/m.exec(info.toString("utf8"))?.[1]);
  if (!Number.isSafeInteger(count) || count < 1) throw invalidPresentation();
  if (count > limit) throw new PdfJobError(413, "TOO_MANY_SLIDES", `Загрузите презентацию с ${limit} страницами или меньше.`);
  return count;
}

export async function renderPresentationPdfPage(
  filename: string, directory: string, page: number, signal: AbortSignal,
): Promise<Buffer> {
  const number = String(page);
  const raster = await runPresentationTool(process.env.PRESENTATION_PDFTOPPM ?? "pdftoppm", [
    "-f", number, "-l", number, "-singlefile", "-scale-to", String(MAX_SLIDE_IMAGE_EDGE), "-png", filename,
  ], directory, signal, MAX_RASTER_BYTES);
  const image = await sharp(raster, { limitInputPixels: MAX_SLIDE_IMAGE_EDGE ** 2, failOn: "error" })
    .timeout({ seconds: 5 }).webp({ quality: 90 }).toBuffer().catch(() => { throw invalidPresentation(); });
  signal.throwIfAborted();
  if (image.length > MAX_SLIDE_IMAGE_BYTES) {
    throw new PdfJobError(413, "PRESENTATION_TOO_LARGE", "Страница занимает слишком много места. Уменьшите изображения в PDF.");
  }
  return image;
}

function pdfTooLarge(): PdfJobError {
  return new PdfJobError(413, "PRESENTATION_TOO_LARGE", "Размер PDF превышает 30 МиБ.");
}

async function stagePdf(request: IncomingMessage, filename: string, signal: AbortSignal): Promise<void> {
  if (Number(request.headers["content-length"]) > MAX_PDF_PRESENTATION_BYTES) throw pdfTooLarge();
  const file = await open(filename, "wx", 0o600);
  const prefix = Buffer.alloc(1024);
  const abort = (): void => { request.destroy(); };
  signal.addEventListener("abort", abort, { once: true });
  let total = 0;
  try {
    signal.throwIfAborted();
    for await (const chunk of request) {
      signal.throwIfAborted();
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
      if (total + bytes.length > MAX_PDF_PRESENTATION_BYTES) throw pdfTooLarge();
      if (total < prefix.length) bytes.copy(prefix, total, 0, prefix.length - total);
      await file.writeFile(bytes);
      total += bytes.length;
    }
    if (!hasPdfHeader(prefix)) throw invalidPresentation();
  } finally {
    signal.removeEventListener("abort", abort);
    await file.close();
  }
}

export async function withStagedPresentationPdf<T>(
  request: IncomingMessage, signal: AbortSignal, operation: (filename: string, directory: string) => Promise<T>,
): Promise<T> {
  signal.throwIfAborted();
  const directory = await mkdtemp(path.join(path.resolve(tmpdir()), "rimo-presentation-pdf-"));
  try {
    const filename = path.join(directory, "slides.pdf");
    await stagePdf(request, filename, signal);
    return await operation(filename, directory);
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  }
}
