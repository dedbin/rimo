import sharp from "sharp";

import {
  MAX_PRESENTATION_RESULT_BYTES, MAX_SLIDE_IMAGE_EDGE, PRESENTATION_RESULT_TYPE, unpackPresentationSlides,
} from "../export-worker/presentation-contract";
import type { PresentationFileType } from "../lib/board/presentations";
import type { AssetSummary } from "../types/service";
import { requireBoardAccess } from "./access";
import { storeBoardImages } from "./assets";
import { getServerConfig } from "./config";
import { readWorkerBody, readWorkerError, workerEndpoint } from "./exports/worker-transport";
import { HttpError } from "./http-error";

function invalidResponse(): HttpError {
  return new HttpError(502, "INVALID_PRESENTATION_RESPONSE", "Не удалось получить слайды. Попробуйте загрузить файл ещё раз.");
}

function importUnavailable(): HttpError {
  return new HttpError(503, "PRESENTATION_IMPORT_UNAVAILABLE", "Импорт презентаций временно недоступен. Попробуйте позже.");
}

async function requestSlides(source: Buffer, type: PresentationFileType, signal: AbortSignal): Promise<Buffer[]> {
  const token = process.env.PDF_WORKER_TOKEN;
  if (!token || token.length < 32) throw importUnavailable();
  const url = workerEndpoint("import-slides");
  const response = await fetch(url, {
    method: "POST", body: new Uint8Array(source),
    headers: { Authorization: `Bearer ${token}`, "Content-Type": type },
    signal: AbortSignal.any([signal, AbortSignal.timeout(35_000)]), cache: "no-store", redirect: "error",
  }).catch(() => { signal.throwIfAborted(); throw importUnavailable(); });
  if (response.ok && response.headers.get("content-type") !== PRESENTATION_RESULT_TYPE) {
    await response.body?.cancel();
    throw invalidResponse();
  }
  const result = await readWorkerBody(response, response.ok ? MAX_PRESENTATION_RESULT_BYTES : 32_768, invalidResponse, invalidResponse)
    .catch((error: unknown) => {
      signal.throwIfAborted();
      if (error instanceof HttpError) throw error;
      throw importUnavailable();
    });
  if (!response.ok) {
    if (response.status === 429) throw new HttpError(429, "PRESENTATION_IMPORT_BUSY", "Сервис занят обработкой файлов. Попробуйте немного позже.");
    if (response.status === 504) throw new HttpError(504, "PRESENTATION_IMPORT_TIMEOUT", "Файл не успел обработаться. Уменьшите размер изображений или разделите презентацию.");
    if (response.status === 503) throw importUnavailable();
    const fallback = { code: "PRESENTATION_IMPORT_FAILED", message: "Не удалось обработать презентацию." };
    const error = readWorkerError(result, fallback);
    throw new HttpError([400, 413].includes(response.status) ? response.status : 502, error.code, error.message);
  }
  const slides = unpackPresentationSlides(result);
  if (!slides) throw invalidResponse();
  return slides;
}

export async function importPresentation(
  boardId: string, userId: string, source: Buffer, type: PresentationFileType, signal: AbortSignal,
): Promise<AssetSummary[]> {
  try {
    signal.throwIfAborted();
    const slides = await requestSlides(source, type, signal);
    await requireBoardAccess(boardId, userId, "edit");
    const { maxUploadBytes, maxImagePixels } = getServerConfig();
    const images = [];
    for (const data of slides) {
      signal.throwIfAborted();
      if (data.length > maxUploadBytes) throw new HttpError(413, "SLIDE_IMAGE_TOO_LARGE", "Изображение слайда слишком большое.");
      const metadata = await sharp(data, { limitInputPixels: maxImagePixels, failOn: "error" }).metadata().catch(() => {
        throw invalidResponse();
      });
      const { format, pages, width, height } = metadata;
      if (format !== "webp" || (pages ?? 1) !== 1 || width < 1 || height < 1 || width > MAX_SLIDE_IMAGE_EDGE ||
          height > MAX_SLIDE_IMAGE_EDGE || width * height > maxImagePixels) throw invalidResponse();
      images.push({ data, width, height });
    }
    return await storeBoardImages(boardId, userId, images, signal);
  } catch (error) {
    if (signal.aborted) throw new HttpError(499, "PRESENTATION_IMPORT_CANCELLED", "Загрузка презентации отменена.");
    throw error;
  }
}
