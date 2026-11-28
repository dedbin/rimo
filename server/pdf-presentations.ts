import { MAX_PDF_PRESENTATION_BYTES, MAX_PDF_PRESENTATION_PAGES } from "../lib/board/presentations";
import { isUuid, requireBoardAccess } from "./access";
import { resolveStoragePath } from "./asset-storage";
import { storeBoardPdf } from "./assets";
import { getPool } from "./db";
import { HttpError } from "./http-error";
import { PdfPageCache, type RenderedPdfPage } from "./pdf-page-cache";
import { openPdfPresentation, renderPdfSourcePage } from "./pdf-presentation-worker";

export interface PdfSourceAsset {
  readonly id: string;
  readonly storage_key: string;
  readonly byte_size: string;
  readonly page_count: number | null;
}

const cache = new PdfPageCache();

function missingPage(): HttpError {
  return new HttpError(404, "PDF_PAGE_NOT_FOUND", "Страница PDF недоступна.");
}

function pageKey(assetId: string, page: number): string {
  return `${assetId}:${page}`;
}

export async function importBoardPdf(boardId: string, userId: string, bytes: Buffer, signal: AbortSignal) {
  const { first, pageCount } = await openPdfPresentation(bytes, signal);
  const asset = await storeBoardPdf(boardId, userId, { data: bytes, width: first.width, height: first.height, pageCount }, signal);
  cache.put(pageKey(asset.id, 1), first);
  return { asset, pageCount };
}

export async function renderPdfAssetPage(source: PdfSourceAsset, page: number, signal: AbortSignal): Promise<RenderedPdfPage> {
  const byteSize = Number(source.byte_size);
  if (!Number.isSafeInteger(byteSize) || byteSize < 1 || byteSize > MAX_PDF_PRESENTATION_BYTES ||
      !source.page_count || source.page_count > MAX_PDF_PRESENTATION_PAGES ||
      !Number.isInteger(page) || page < 1 || page > source.page_count) throw missingPage();
  return cache.get(pageKey(source.id, page), signal, (renderSignal) =>
    renderPdfSourcePage(resolveStoragePath(source.storage_key), byteSize, page, renderSignal));
}

export async function downloadPdfAssetPage(assetId: string, page: number, userId: string, signal: AbortSignal): Promise<Response> {
  if (!isUuid(assetId) || !Number.isInteger(page) || page < 1 || page > MAX_PDF_PRESENTATION_PAGES) throw missingPage();
  const result = await getPool().query<PdfSourceAsset & { board_id: string }>(
    "SELECT id, board_id, storage_key, byte_size, page_count FROM assets WHERE id = $1 AND mime_type = 'application/pdf'", [assetId],
  );
  const source = result.rows[0];
  if (!source) throw missingPage();
  await requireBoardAccess(source.board_id, userId);
  const image = await renderPdfAssetPage(source, page, signal);
  await requireBoardAccess(source.board_id, userId);
  signal.throwIfAborted();
  return new Response(new Uint8Array(image.bytes), { headers: {
    "Content-Type": "image/webp", "Content-Length": String(image.bytes.length),
    "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
  } });
}
