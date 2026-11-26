// @vitest-environment node
import { createHash } from "node:crypto";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { PDF_PRESENTATION_TYPE } from "../lib/board/presentations";
import { copyBoardAssets } from "../server/asset-copy";
import { readStoredAsset, storeAsset } from "../server/asset-storage";

const db = vi.hoisted(() => ({ poolQuery: vi.fn(), clientQuery: vi.fn(), release: vi.fn() }));

vi.mock("../server/db", () => ({
  getPool: () => ({
    query: db.poolQuery,
    connect: async () => ({ query: db.clientQuery, release: db.release }),
  }),
}));
vi.mock("../server/asset-storage", () => ({ readStoredAsset: vi.fn(), storeAsset: vi.fn(), removeStoredAsset: vi.fn() }));
vi.mock("../server/quotas", () => ({ assertAssetQuota: vi.fn() }));

const source = "00000000-0000-0000-0000-000000000001";
const destination = "00000000-0000-0000-0000-000000000002";
const asset = "00000000-0000-0000-0000-000000000003";
const member = "board-member";

function sourceAccess(role: "viewer" | "editor", mimeType: typeof PDF_PRESENTATION_TYPE | "image/webp"): { bytes: Buffer; storageKey: string } {
  const pdf = mimeType === PDF_PRESENTATION_TYPE;
  const bytes = Buffer.from(pdf ? "%PDF-1.7" : "stored WebP bytes");
  const storageKey = `${asset}.${pdf ? "pdf" : "webp"}`;
  const sourceAsset = {
    id: asset, board_id: source, storage_key: storageKey, sha256: createHash("sha256").update(bytes).digest("hex"),
    byte_size: String(bytes.length), width: 200, height: 300, mime_type: mimeType, page_count: pdf ? 157 : null,
  };
  const roles = (boardId: unknown): { rows: { role: string }[] } => {
    if (boardId === destination) return { rows: [{ role: "owner" }] };
    if (boardId === source) return { rows: [{ role }] };
    return { rows: [] };
  };

  db.poolQuery.mockImplementation(async (query: string, params: unknown[]) => {
    if (query.startsWith("SELECT CASE WHEN")) return roles(params[0]);
    if (query.startsWith("SELECT DISTINCT board_id")) return { rows: [{ board_id: source }] };
    throw new Error(`Unexpected pool query: ${query}`);
  });
  db.clientQuery.mockImplementation(async (query: string, params: unknown[] = []) => {
    if (["BEGIN", "ROLLBACK", "COMMIT"].includes(query)) return { rows: [] };
    if (query.startsWith("SELECT CASE WHEN")) return roles(params[0]);
    if (query.startsWith("SELECT id, owner_id")) return { rows: [{ id: destination, owner_id: member }] };
    if (query.startsWith("SELECT * FROM assets WHERE id")) return { rows: [sourceAsset] };
    if (query.startsWith("SELECT * FROM assets WHERE board_id")) return { rows: [] };
    if (query.startsWith("INSERT INTO assets")) {
      const [id, board_id, , storage_key, sha256, mime_type, length, width, height, page_count] = params;
      return { rows: [{ id, board_id, storage_key, sha256, mime_type, byte_size: String(length), width, height, page_count }] };
    }
    throw new Error(`Unexpected transaction query: ${query}`);
  });
  vi.mocked(readStoredAsset).mockResolvedValue(bytes);
  return { bytes, storageKey };
}

describe("copying a board asset across boards", () => {
  beforeEach(() => vi.resetAllMocks());

  it("rejects a PDF copy by a source-board viewer before reading the original", async () => {
    sourceAccess("viewer", PDF_PRESENTATION_TYPE);

    await expect(copyBoardAssets(destination, member, [asset])).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });

    expect(readStoredAsset).not.toHaveBeenCalled();
    expect(storeAsset).not.toHaveBeenCalled();
    expect(db.clientQuery).toHaveBeenCalledWith("ROLLBACK");
    expect(db.release).toHaveBeenCalledOnce();
  });

  it("lets a source-board editor copy the PDF and retains its page count", async () => {
    const { bytes, storageKey } = sourceAccess("editor", PDF_PRESENTATION_TYPE);

    const copied = (await copyBoardAssets(destination, member, [asset]))[asset];

    expect(copied).toMatchObject({ mimeType: PDF_PRESENTATION_TYPE, pageCount: 157, size: bytes.length });
    expect(copied.id).not.toBe(asset);
    expect(readStoredAsset).toHaveBeenCalledExactlyOnceWith(storageKey);
    expect(storeAsset).toHaveBeenCalledExactlyOnceWith(`${copied.id}.pdf`, bytes);
    expect(db.clientQuery).toHaveBeenCalledWith("COMMIT");
  });

  it("still lets a source-board viewer copy an ordinary WebP image", async () => {
    const { bytes, storageKey } = sourceAccess("viewer", "image/webp");

    const copied = (await copyBoardAssets(destination, member, [asset]))[asset];

    expect(copied.mimeType).toBe("image/webp");
    expect(copied).not.toHaveProperty("pageCount");
    expect(readStoredAsset).toHaveBeenCalledExactlyOnceWith(storageKey);
    expect(storeAsset).toHaveBeenCalledExactlyOnceWith(`${copied.id}.webp`, bytes);
  });
});
