import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import sharp from "sharp";

import {
  MAX_PRESENTATION_FILE_BYTES, MAX_PRESENTATION_SLIDES, PPTX_PRESENTATION_TYPE, type PresentationFileType,
} from "../lib/board/presentations";
import { PdfJobError } from "./contract";
import { MAX_PRESENTATION_IMAGE_BYTES, MAX_SLIDE_IMAGE_BYTES, MAX_SLIDE_IMAGE_EDGE } from "./presentation-contract";
import { validatePowerPoint } from "./presentation-powerpoint";
import { runPresentationTool } from "./presentation-tools";

const MAX_CONVERTED_PDF_BYTES = 48 * 1024 * 1024;
const MAX_RASTER_BYTES = 12 * 1024 * 1024;
const OFFICE_EXPORT_FILTER = 'pdf:impress_pdf_Export:{"ExportHiddenSlides":{"type":"boolean","value":"true"}}';
const OFFICE_PROFILE = `<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry">
  <item oor:path="/org.openoffice.Office.Common/Security/Scripting">
    <prop oor:name="DisableMacrosExecution" oor:op="fuse"><value>true</value></prop>
    <prop oor:name="DisableActiveContent" oor:op="fuse"><value>true</value></prop>
    <prop oor:name="BlockUntrustedRefererLinks" oor:op="fuse"><value>true</value></prop>
  </item>
</oor:items>`;

function invalidPresentation(): PdfJobError {
  return new PdfJobError(400, "INVALID_PRESENTATION", "Не удалось прочитать слайды. Проверьте, что файл открывается и не защищён паролем.");
}

async function preparePdf(
  source: Buffer, type: PresentationFileType, directory: string, signal: AbortSignal,
): Promise<string> {
  const pdf = path.join(directory, "slides.pdf");
  if (type !== PPTX_PRESENTATION_TYPE) {
    if (!source.subarray(0, 1024).includes(Buffer.from("%PDF-"))) throw invalidPresentation();
    await writeFile(pdf, source, { signal, mode: 0o600 });
    return pdf;
  }

  await validatePowerPoint(source, signal);
  const pptx = path.join(directory, "slides.pptx");
  const profile = path.join(directory, "profile");
  const profileUser = path.join(profile, "user");
  await mkdir(profileUser, { recursive: true });
  await writeFile(path.join(profileUser, "registrymodifications.xcu"), OFFICE_PROFILE, { signal, mode: 0o600 });
  await writeFile(pptx, source, { signal, mode: 0o600 });
  await runPresentationTool(process.env.PRESENTATION_SOFFICE ?? "soffice", [
    `-env:UserInstallation=${pathToFileURL(profile).href}`, "--headless", "--norestore",
    "--infilter=Impress MS PowerPoint 2007 XML", "--convert-to", OFFICE_EXPORT_FILTER, "--outdir", directory, pptx,
  ], directory, signal, 64 * 1024);
  const document = await stat(pdf).catch(() => { throw invalidPresentation(); });
  if (!document.isFile() || document.size === 0) throw invalidPresentation();
  if (document.size > MAX_CONVERTED_PDF_BYTES) {
    throw new PdfJobError(413, "PRESENTATION_TOO_LARGE", "Презентация слишком большая после преобразования. Уменьшите размер изображений.");
  }
  return pdf;
}

export async function convertPresentation(source: Buffer, type: PresentationFileType, signal: AbortSignal): Promise<Buffer[]> {
  signal.throwIfAborted();
  if (!source.length) throw invalidPresentation();
  if (source.length > MAX_PRESENTATION_FILE_BYTES) throw new PdfJobError(413, "PRESENTATION_TOO_LARGE", "Размер файла превышает 10 МиБ.");
  const tempRoot = path.resolve(tmpdir());
  const directory = await mkdtemp(path.join(tempRoot, "rimo-presentation-"));
  try {
    const pdf = await preparePdf(source, type, directory, signal);
    const info = await runPresentationTool(process.env.PRESENTATION_PDFINFO ?? "pdfinfo", [pdf], directory, signal, 64 * 1024);
    const count = Number(/^Pages:\s+(\d+)\s*$/m.exec(info.toString("utf8"))?.[1]);
    if (!Number.isSafeInteger(count) || count < 1) throw invalidPresentation();
    if (count > MAX_PRESENTATION_SLIDES) {
      throw new PdfJobError(413, "TOO_MANY_SLIDES", `Загрузите презентацию с ${MAX_PRESENTATION_SLIDES} слайдами или меньше.`);
    }
    const slides: Buffer[] = [];
    let total = 0;
    for (let page = 1; page <= count; page += 1) {
      const raster = await runPresentationTool(process.env.PRESENTATION_PDFTOPPM ?? "pdftoppm", [
        "-f", String(page), "-l", String(page), "-singlefile", "-scale-to", String(MAX_SLIDE_IMAGE_EDGE), "-png", pdf,
      ], directory, signal, MAX_RASTER_BYTES);
      const image = await sharp(raster, { limitInputPixels: MAX_SLIDE_IMAGE_EDGE ** 2, failOn: "error" })
        .timeout({ seconds: 5 }).webp({ quality: 90 }).toBuffer().catch(() => { throw invalidPresentation(); });
      signal.throwIfAborted();
      total += image.length;
      if (image.length > MAX_SLIDE_IMAGE_BYTES || total > MAX_PRESENTATION_IMAGE_BYTES) {
        throw new PdfJobError(413, "PRESENTATION_TOO_LARGE", "Слайды занимают слишком много места. Уменьшите изображения или разделите презентацию.");
      }
      slides.push(image);
    }
    return slides;
  } finally {
    // mkdtemp creates this private directory directly under the system temp directory.
    if (path.dirname(directory) === tempRoot && path.basename(directory).startsWith("rimo-presentation-")) {
      await rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
    }
  }
}
