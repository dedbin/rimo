// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

import { storeBoardImages, storeBoardPdf } from "../server/assets";

const { query, inTransaction, requireBoardAccess, storeAsset, removeStoredAsset, assertAssetQuota } = vi.hoisted(() => ({
  query: vi.fn(), inTransaction: vi.fn(), requireBoardAccess: vi.fn(), storeAsset: vi.fn(),
  removeStoredAsset: vi.fn(), assertAssetQuota: vi.fn(),
}));
vi.mock("../server/db", () => ({ inTransaction }));
vi.mock("../server/access", () => ({ requireBoardAccess }));
vi.mock("../server/asset-storage", () => ({ storeAsset, removeStoredAsset }));
vi.mock("../server/quotas", () => ({ assertAssetQuota }));

const first = { data: Buffer.from("first"), width: 1, height: 1 };
const second = { data: Buffer.from("second"), width: 2, height: 1 };

function mockTransaction({ commitError, lockedTable }: { commitError?: Error; lockedTable?: "board_members" | "board_invites" } = {}): void {
  inTransaction.mockImplementation(async (operation: (client: { query: typeof query }) => Promise<unknown>) => {
    const result = await operation({ query });
    if (commitError) throw commitError;
    return result;
  });
  query.mockImplementation(async (sql: string, args: readonly unknown[]) => {
    if (sql.includes("FROM boards")) return { rows: [{ owner_id: "owner" }] };
    if (sql.includes("FROM assets")) return { rows: [] };
    if (lockedTable && sql.includes(`FROM ${lockedTable}`)) {
      throw Object.assign(new Error("Row locked"), { code: "55P03" });
    }
    if (sql.includes("FROM board_members")) return { rows: [{ invite_id: "invite" }] };
    if (sql.includes("FROM board_invites")) return { rows: [{ id: "invite" }] };
    const [id, boardId, , storageKey, sha256, mimeType, bytes, width, height, pageCount] = args;
    return { rows: [{ id, board_id: boardId, storage_key: storageKey, sha256, byte_size: bytes, width, height, mime_type: mimeType, page_count: pageCount }] };
  });
}

afterEach(() => vi.resetAllMocks());

describe("batch presentation storage", () => {
  it("stores one original with its verified page count and first page dimensions", async () => {
    mockTransaction();
    const pdf = { data: Buffer.from("%PDF-1.7"), width: 1127, height: 1600, pageCount: 157 };
    const asset = await storeBoardPdf("board", "owner", pdf, new AbortController().signal);
    expect(asset).toMatchObject({ mimeType: "application/pdf", width: 1127, height: 1600, size: pdf.data.length });
    expect(storeAsset).toHaveBeenCalledExactlyOnceWith(`${asset.id}.pdf`, pdf.data);
    const insert = query.mock.calls.find(([statement]) => statement.includes("INSERT INTO assets"));
    expect(insert?.[1].at(-1)).toBe(157);
  });
  it("charges and writes each unique image once while preserving the slide order", async () => {
    mockTransaction();
    const slides = await storeBoardImages("board", "user", [first, second, first]);
    expect(slides.map((slide) => slide.width)).toEqual([1, 2, 1]);
    expect(slides[0].url).toBe(slides[2].url);
    expect(storeAsset).toHaveBeenCalledTimes(2);
    expect(assertAssetQuota).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
      boardId: "board", ownerId: "owner", additionalBytes: first.data.length + second.data.length,
    });
  });

  it("removes the batch files when edit access is revoked before commit", async () => {
    mockTransaction();
    requireBoardAccess.mockResolvedValueOnce({ role: "editor" }).mockRejectedValueOnce(new Error("Access revoked"));
    await expect(storeBoardImages("board", "user", [first, second])).rejects.toThrow("Access revoked");
    expect(removeStoredAsset.mock.calls).toEqual(storeAsset.mock.calls.map(([key]) => [key]));
  });

  it.each(["board_members", "board_invites"] as const)("rolls back promptly while %s is locked", async (lockedTable) => {
    mockTransaction({ lockedTable });
    await expect(storeBoardImages("board", "user", [first, second])).rejects.toMatchObject({ status: 409, code: "BOARD_ACCESS_BUSY" });
    const locks = query.mock.calls.filter(([sql]) => typeof sql === "string" && sql.includes("FOR SHARE NOWAIT"));
    expect(locks.map(([, args]) => args)).toEqual(lockedTable === "board_members" ? [["board", "user"]] : [["board", "user"], ["invite"]]);
    expect(requireBoardAccess).toHaveBeenCalledOnce();
    expect(removeStoredAsset.mock.calls).toEqual(storeAsset.mock.calls.map(([key]) => [key]));
  });

  it("keeps files when the transaction commit result is uncertain", async () => {
    mockTransaction({ commitError: new Error("Connection lost") });
    const report = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      await expect(storeBoardImages("board", "user", [first])).rejects.toThrow("Connection lost");
      expect(storeAsset).toHaveBeenCalledOnce();
      expect(removeStoredAsset).not.toHaveBeenCalled();
    } finally { report.mockRestore(); }
  });
});
