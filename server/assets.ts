import { createHash, randomUUID } from "node:crypto";

import type { PoolClient } from "pg";
import sharp from "sharp";

import type { AssetSummary } from "../types/service";
import { isUuid, requireBoardAccess } from "./access";
import { createAssetDownloadResponse, type AssetDownloadOptions } from "./asset-download";
import { removeStoredAsset, storeAsset } from "./asset-storage";
import { getServerConfig } from "./config";
import { getPool, inTransaction } from "./db";
import { HttpError } from "./http-error";
import { assertAssetQuota } from "./quotas";

interface AssetRow {
  id: string;
  board_id: string;
  storage_key: string;
  mime_type: string;
  byte_size: string;
  width: number;
  height: number;
  sha256: string;
}

interface NormalizedImage {
  readonly data: Buffer;
  readonly width: number;
  readonly height: number;
}

type AssetToStore = NormalizedImage & (
  { readonly mimeType: "image/webp"; readonly pageCount?: never } |
  { readonly mimeType: "application/pdf"; readonly pageCount: number }
);

function summarize(row: AssetRow): AssetSummary {
  return {
    id: row.id,
    url: `/api/assets/${row.id}`,
    mimeType: row.mime_type,
    width: row.width,
    height: row.height,
    size: Number(row.byte_size),
  };
}

export async function normalizeImage(bytes: Buffer): Promise<NormalizedImage> {
  const config = getServerConfig();
  if (!bytes.length || bytes.length > config.maxUploadBytes) {
    throw new HttpError(413, "FILE_TOO_LARGE", "Превышен допустимый размер изображения.");
  }
  try {
    const image = sharp(bytes, { limitInputPixels: config.maxImagePixels, failOn: "error" });
    const metadata = await image.metadata();
    if (!metadata.format || !["jpeg", "png", "webp", "gif"].includes(metadata.format)) {
      throw new Error("Unsupported image format");
    }
    const { data, info } = await image.rotate().webp({ quality: 90 }).toBuffer({ resolveWithObject: true });
    if (data.length > config.maxUploadBytes) {
      throw new HttpError(413, "FILE_TOO_LARGE", "Превышен допустимый размер изображения.");
    }
    return { data, width: info.width, height: info.height };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, "INVALID_IMAGE", "Нужен корректный файл JPEG, PNG, WebP или GIF.");
  }
}

let activeUploads = 0;

export async function withAssetUpload<T>(operation: () => Promise<T>): Promise<T> {
  if (activeUploads >= 2) {
    throw new HttpError(429, "UPLOAD_BUSY", "Изображения обрабатываются. Повторите немного позже.");
  }
  activeUploads += 1;
  try {
    return await operation();
  } finally {
    activeUploads -= 1;
  }
}

export async function uploadAsset(boardId: string, userId: string, bytes: Buffer): Promise<AssetSummary> {
  await requireBoardAccess(boardId, userId, "edit");
  const normalized = await normalizeImage(bytes);
  const [asset] = await storeBoardImages(boardId, userId, [normalized]);
  return asset;
}

async function lockBoardMembership(client: PoolClient, boardId: string, userId: string): Promise<void> {
  try {
    const { rows: [member] } = await client.query<{ invite_id: string | null }>(
      "SELECT invite_id FROM board_members WHERE board_id = $1 AND user_id = $2 FOR SHARE NOWAIT", [boardId, userId],
    );
    if (member?.invite_id) {
      await client.query("SELECT id FROM board_invites WHERE id = $1 FOR SHARE NOWAIT", [member.invite_id]);
    }
  } catch (error) {
    // Accepting an invitation can hold its lock while waiting for this board.
    if (error && typeof error === "object" && "code" in error && error.code === "55P03") {
      throw new HttpError(409, "BOARD_ACCESS_BUSY", "Права доступа меняются. Повторите загрузку.");
    }
    throw error;
  }
}

/** Publishes normalized WebP images together, returning one reference per input in order. */
export async function storeBoardImages(
  boardId: string, userId: string, images: readonly NormalizedImage[], signal?: AbortSignal,
): Promise<AssetSummary[]> {
  return storeBoardAssets(boardId, userId, images.map((image) => ({ ...image, mimeType: "image/webp" })), signal);
}

export async function storeBoardPdf(
  boardId: string, userId: string, pdf: NormalizedImage & { readonly pageCount: number }, signal: AbortSignal,
): Promise<AssetSummary> {
  const [asset] = await storeBoardAssets(boardId, userId, [{ ...pdf, mimeType: "application/pdf" }], signal);
  return asset;
}

async function storeBoardAssets(
  boardId: string, userId: string, images: readonly AssetToStore[], signal?: AbortSignal,
): Promise<AssetSummary[]> {
  signal?.throwIfAborted();
  const hashes = images.map(({ data }) => createHash("sha256").update(data).digest("hex"));
  const unique = new Map(hashes.map((hash, index) => [hash, images[index]]));
  const written: string[] = [];
  let commitAttempted = false;
  try {
    return await inTransaction(async (client) => {
      signal?.throwIfAborted();
      const board = await client.query<{ owner_id: string }>(
        "SELECT owner_id FROM boards WHERE id = $1 FOR UPDATE", [boardId],
      );
      if (!board.rows.length) throw new HttpError(404, "BOARD_NOT_FOUND", "Доска недоступна.");
      await requireBoardAccess(boardId, userId, "edit", client);
      const existing = await client.query<AssetRow>(
        "SELECT * FROM assets WHERE board_id = $1 AND sha256 = ANY($2::text[])", [boardId, [...unique.keys()]],
      );
      const assets = new Map(existing.rows.map((row) => [row.sha256, summarize(row)]));
      const missing = [...unique].filter(([hash]) => !assets.has(hash));
      await assertAssetQuota(client, {
        boardId, ownerId: board.rows[0].owner_id,
        additionalBytes: missing.reduce((total, [, image]) => total + image.data.length, 0),
      });
      for (const [sha256, image] of missing) {
        signal?.throwIfAborted();
        const id = randomUUID();
        const storageKey = `${id}.${image.mimeType === "application/pdf" ? "pdf" : "webp"}`;
        await storeAsset(storageKey, image.data);
        written.push(storageKey);
        const inserted = await client.query<AssetRow>(
          `INSERT INTO assets(id, board_id, uploaded_by, storage_key, sha256, mime_type, byte_size, width, height, page_count)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
          [id, boardId, userId, storageKey, sha256, image.mimeType, image.data.length, image.width, image.height, image.pageCount ?? null],
        );
        assets.set(sha256, summarize(inserted.rows[0]));
      }
      if (board.rows[0].owner_id !== userId) await lockBoardMembership(client, boardId, userId);
      await requireBoardAccess(boardId, userId, "edit", client);
      signal?.throwIfAborted();
      const result = hashes.map((hash) => assets.get(hash)!);
      commitAttempted = true;
      return result;
    });
  } catch (error) {
    if (!commitAttempted) {
      const cleanup = await Promise.allSettled(written.map((key) => removeStoredAsset(key)));
      if (cleanup.some((result) => result.status === "rejected")) console.error("Asset upload cleanup incomplete");
    } else if (written.length) {
      // A lost COMMIT response can still mean the assets are durable.
      console.error("Asset upload commit uncertain; retained files for recovery", { count: written.length });
    }
    throw error;
  }
}

export async function downloadAsset(
  assetId: string, userId: string, options: AssetDownloadOptions = {},
): Promise<Response> {
  if (!isUuid(assetId)) throw new HttpError(404, "ASSET_NOT_FOUND", "Изображение недоступно.");
  const result = await getPool().query<AssetRow>("SELECT * FROM assets WHERE id = $1", [assetId]);
  const asset = result.rows[0];
  if (!asset || asset.mime_type === "application/pdf") throw new HttpError(404, "ASSET_NOT_FOUND", "Изображение недоступно.");
  await requireBoardAccess(asset.board_id, userId);
  return createAssetDownloadResponse({
    id: asset.id, storageKey: asset.storage_key, mimeType: asset.mime_type, byteSize: Number(asset.byte_size),
  }, options);
}
