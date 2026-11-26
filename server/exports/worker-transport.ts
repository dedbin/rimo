import { HttpError } from "../http-error";

export function workerEndpoint(endpoint: string): URL {
  const url = new URL(process.env.PDF_WORKER_URL ?? "http://127.0.0.1:3100");
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname !== "/") {
    throw new Error("PDF_WORKER_URL must be an HTTP(S) origin");
  }
  url.pathname = `/${endpoint}`;
  return url;
}

export async function readWorkerBody(
  response: Response, maximum: number, tooLarge: () => HttpError, empty: () => HttpError,
): Promise<Buffer> {
  if (Number(response.headers.get("content-length")) > maximum) {
    await response.body?.cancel();
    throw tooLarge();
  }
  const reader = response.body?.getReader();
  if (!reader) throw empty();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      total += chunk.value.byteLength;
      if (total > maximum) {
        await reader.cancel();
        throw tooLarge();
      }
      chunks.push(Buffer.from(chunk.value));
    }
    return Buffer.concat(chunks, total);
  } finally { reader.releaseLock(); }
}

export function readWorkerError(bytes: Buffer, fallback: { code: string; message: string }): { code: string; message: string } {
  let { code, message } = fallback;
  try {
    const value = JSON.parse(bytes.toString("utf8")) as { error?: { code?: unknown; message?: unknown } };
    if (typeof value.error?.message === "string" && value.error.message.length <= 500) message = value.error.message;
    if (typeof value.error?.code === "string" && /^[A-Z_]{1,64}$/.test(value.error.code)) code = value.error.code;
  } catch { /* A worker failure without JSON remains a bounded generic error. */ }
  return { code, message };
}
