import { openAsBlob } from "node:fs";

import sharp from "sharp";

import { MAX_SLIDE_IMAGE_BYTES, MAX_SLIDE_IMAGE_EDGE } from "../export-worker/presentation-contract";
import { MAX_PDF_PRESENTATION_PAGES, PDF_PRESENTATION_TYPE } from "../lib/board/presentations";
import { readWorkerBody, readWorkerError, workerEndpoint } from "./exports/worker-transport";
import { HttpError } from "./http-error";
import type { RenderedPdfPage } from "./pdf-page-cache";

type Input = Buffer | { readonly file: string; readonly byteSize: number };

function invalidResponse(): HttpError {
  return new HttpError(502, "INVALID_PRESENTATION_RESPONSE", "Сервер вернул некорректную страницу PDF.");
}

function unavailable(): HttpError {
  return new HttpError(503, "PRESENTATION_IMPORT_UNAVAILABLE", "Страницы PDF временно недоступны. Попробуйте позже.");
}

function requirePageCount(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > MAX_PDF_PRESENTATION_PAGES) throw invalidResponse();
  return value;
}

async function requestWorker(
  endpoint: string, input: Input, signal: AbortSignal, page?: number,
): Promise<Response> {
  signal.throwIfAborted();
  const token = process.env.PDF_WORKER_TOKEN;
  if (!token || token.length < 32) throw unavailable();
  const url = workerEndpoint(endpoint);
  if (page !== undefined) url.searchParams.set("page", String(page));
  let body: Uint8Array<ArrayBuffer> | Blob;
  if (Buffer.isBuffer(input)) body = new Uint8Array(input);
  else {
    body = await openAsBlob(input.file).catch(() => { throw new HttpError(409, "PDF_ASSET_CHANGED", "Исходный PDF недоступен."); });
    if (body.size !== input.byteSize) throw new HttpError(409, "PDF_ASSET_CHANGED", "Размер исходного PDF изменился.");
  }
  const response = await fetch(url, {
    method: "POST", body, headers: { Authorization: `Bearer ${token}`, "Content-Type": PDF_PRESENTATION_TYPE },
    signal: AbortSignal.any([signal, AbortSignal.timeout(35_000)]), cache: "no-store", redirect: "error",
  }).catch(() => { signal.throwIfAborted(); throw unavailable(); });
  if (response.ok) return response;
  const errorBody = await readWorkerBody(response, 32_768, invalidResponse, invalidResponse);
  const error = readWorkerError(errorBody, { code: "PRESENTATION_IMPORT_FAILED", message: "Не удалось открыть страницу PDF." });
  const status = [400, 413, 429, 503, 504].includes(response.status) ? response.status : 502;
  throw new HttpError(status, error.code, error.message);
}

async function readPage(response: Response, signal: AbortSignal): Promise<RenderedPdfPage> {
  if (response.headers.get("content-type") !== "image/webp") {
    await response.body?.cancel();
    throw invalidResponse();
  }
  const bytes = await readWorkerBody(response, MAX_SLIDE_IMAGE_BYTES, invalidResponse, invalidResponse)
    .catch((error: unknown) => { signal.throwIfAborted(); throw error instanceof HttpError ? error : unavailable(); });
  const metadata = await sharp(bytes, { limitInputPixels: MAX_SLIDE_IMAGE_EDGE ** 2, failOn: "error" }).metadata()
    .catch(() => { throw invalidResponse(); });
  const { format, pages, width, height } = metadata;
  if (format !== "webp" || (pages ?? 1) !== 1 || width < 1 || height < 1 || width > MAX_SLIDE_IMAGE_EDGE || height > MAX_SLIDE_IMAGE_EDGE) {
    throw invalidResponse();
  }
  signal.throwIfAborted();
  return { bytes, width, height };
}

export async function openPdfPresentation(bytes: Buffer, signal: AbortSignal): Promise<{ pageCount: number; first: RenderedPdfPage }> {
  const response = await requestWorker("open-presentation-pdf", bytes, signal);
  const first = await readPage(response, signal);
  return { pageCount: requirePageCount(Number(response.headers.get("x-pdf-page-count"))), first };
}

export async function inspectPdfSourceFile(file: string, byteSize: number, signal: AbortSignal): Promise<number> {
  const response = await requestWorker("inspect-presentation-pdf", { file, byteSize }, signal);
  const body = await readWorkerBody(response, 1024, invalidResponse, invalidResponse);
  let value: unknown;
  try { value = JSON.parse(body.toString("utf8")) as unknown; }
  catch { /* The bounded worker response must be JSON. */ }
  return requirePageCount(value && typeof value === "object" && "pageCount" in value ? value.pageCount : null);
}

export async function renderPdfSourcePage(file: string, byteSize: number, page: number, signal: AbortSignal): Promise<RenderedPdfPage> {
  return readPage(await requestWorker("presentation-pdf-page", { file, byteSize }, signal, page), signal);
}
