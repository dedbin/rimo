import { MAX_PDF_BYTES, MAX_PDF_HTML_BYTES, MAX_PDF_JOB_BYTES, PdfJobError } from "../../export-worker/contract";
import type { PdfJob, PdfWarning } from "../../export-worker/contract";
import { HttpError } from "../http-error";
import { pdfSnapshotStore } from "./store";
import { readWorkerBody, readWorkerError, workerEndpoint } from "./worker-transport";

type WorkerEndpoint = "inspect" | "render" | "preview";

async function dispatchWorkerRequest(endpoint: WorkerEndpoint, job: PdfJob, signal: AbortSignal, page?: number): Promise<Buffer> {
  if (signal.aborted) throw new HttpError(499, "PDF_CANCELLED", "Экспорт отменён.");
  const token = process.env.PDF_WORKER_TOKEN;
  if (!token || token.length < 32) throw new HttpError(503, "PDF_NOT_CONFIGURED", "PDF пока не настроен на сервере.");
  const url = workerEndpoint(endpoint);
  if (endpoint === "preview") url.searchParams.set("page", String(page));
  const body = JSON.stringify(job);
  if (Buffer.byteLength(body) > MAX_PDF_JOB_BYTES) throw new PdfJobError(413, "PDF_SNAPSHOT_TOO_LARGE", "Снимок PDF слишком большой. Уменьшите область экспорта.");
  try {
    const response = await fetch(url, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body,
      signal: AbortSignal.any([signal, AbortSignal.timeout(35_000)]), cache: "no-store", redirect: "error" });
    if (response.ok && endpoint === "preview" && response.headers.get("content-type") !== "text/html; charset=utf-8") {
      await response.body?.cancel();
      throw new HttpError(502, "PDF_WORKER_INVALID", "Worker вернул некорректный предпросмотр.");
    }
    const maximum = !response.ok || endpoint === "inspect" ? 32_768 : endpoint === "preview" ? MAX_PDF_HTML_BYTES : MAX_PDF_BYTES;
    const bytes = await readWorkerBody(response, maximum,
      () => new HttpError(413, "PDF_TOO_LARGE", "Ответ PDF превышает допустимый размер."),
      () => new HttpError(502, "PDF_WORKER_INVALID", "Worker вернул пустой ответ."));
    if (!response.ok) {
      const { code, message } = readWorkerError(bytes, { code: "PDF_FAILED", message: "Не удалось сформировать PDF." });
      throw new HttpError([400, 413, 429, 499, 504].includes(response.status) ? response.status : 502, code, message);
    }
    if (endpoint === "render" && (response.headers.get("content-type") !== "application/pdf" || bytes.toString("ascii", 0, 5) !== "%PDF-")) {
      throw new HttpError(502, "PDF_WORKER_INVALID", "Worker вернул некорректный PDF.");
    }
    return bytes;
  } catch (error) {
    if (error instanceof HttpError || error instanceof PdfJobError) throw error;
    if (signal.aborted) throw new HttpError(499, "PDF_CANCELLED", "Экспорт отменён.");
    throw new HttpError(503, "PDF_WORKER_UNAVAILABLE", "PDF-worker недоступен или не ответил вовремя. Повторите немного позже.");
  }
}

async function workerRequest(endpoint: WorkerEndpoint, job: PdfJob, signal: AbortSignal, page?: number): Promise<Buffer> {
  return pdfSnapshotStore().dispatch(() => dispatchWorkerRequest(endpoint, job, signal, page));
}

export async function inspectSnapshot(job: PdfJob, signal: AbortSignal): Promise<readonly PdfWarning[]> {
  const bytes = await workerRequest("inspect", job, signal);
  let value: { warnings?: unknown };
  try { value = JSON.parse(bytes.toString("utf8")) as { warnings?: unknown }; }
  catch { throw new HttpError(502, "PDF_WORKER_INVALID", "Некорректный ответ предпросмотра."); }
  if (!Array.isArray(value.warnings) || value.warnings.length > job.pages.length) throw new HttpError(502, "PDF_WORKER_INVALID", "Некорректный ответ предпросмотра.");
  return value.warnings.map((warning: unknown): PdfWarning => {
    if (!warning || typeof warning !== "object" || !("page" in warning) || !("code" in warning) || !("message" in warning) ||
        !Number.isInteger(warning.page) || (warning.page as number) < 0 || (warning.page as number) >= job.pages.length ||
        warning.code !== "TEXT_OVERFLOW" || typeof warning.message !== "string" || warning.message.length > 500) {
      throw new HttpError(502, "PDF_WORKER_INVALID", "Некорректный ответ предпросмотра.");
    }
    return { page: warning.page as number, code: "TEXT_OVERFLOW", message: warning.message };
  });
}

export async function printSnapshot(job: PdfJob, signal: AbortSignal): Promise<Buffer> { return workerRequest("render", job, signal); }

export async function previewSnapshot(job: PdfJob, page: number, signal: AbortSignal): Promise<Buffer> {
  return workerRequest("preview", job, signal, page);
}
