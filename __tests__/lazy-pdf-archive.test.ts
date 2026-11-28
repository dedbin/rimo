import { describe, expect, it } from "vitest";
import * as Y from "yjs";

import { initializeDocument } from "../collaboration-server/document";
import { PDF_PRESENTATION_TYPE } from "../lib/board/presentations";
import { ARCHIVE_FORMAT, ARCHIVE_VERSION, parseManifest, PDF_ARCHIVE_VERSION } from "../server/archive/format";
import { assertArchiveAssets, portableBoard, remapAssets } from "../server/archive/portable";
import { LayerType } from "../types/board-canvas";

const sourceId = "0b4e809c-85a2-44b0-a591-915b3a02b521";
const restoredId = "d06c25ca-3a84-44f9-a0a5-8894d6ab8c64";
const pageCount = 157;
const integrity = { bytes: 128, sha256: "1".repeat(64) };
const asset = { ...integrity, id: sourceId, width: 1127, height: 1600 };
const pdfAsset = { ...asset, mimeType: PDF_PRESENTATION_TYPE, path: `assets/${sourceId}.pdf`, pageCount } as const;
const imageAsset = { ...asset, mimeType: "image/webp", path: `assets/${sourceId}.webp` } as const;

function manifest(entry: unknown, version = PDF_ARCHIVE_VERSION): Buffer {
  return Buffer.from(JSON.stringify({
    format: ARCHIVE_FORMAT, version, createdAt: "2026-11-26T10:00:00Z",
    board: { title: "PDF", revision: 1, schemaVersion: 2 },
    document: { ...integrity, path: "board.yjs" }, portable: { ...integrity, path: "board.json" }, assets: [entry],
  }));
}

function createPresentation(): Y.Doc {
  const document = new Y.Doc();
  initializeDocument(document);
  document.getMap("layers").set("deck", new Y.Map<unknown>(Object.entries({
    type: LayerType.Presentation, x: 0, y: 0, width: 300, height: 400, title: "PDF", activeSlide: 156,
    pdf: { src: `/api/assets/${sourceId}`, pageCount },
  })));
  document.getArray("layerIds").push(["deck"]);
  return document;
}

describe("lazy PDF archives", () => {
  it("preserves the PDF descriptor and selected page while remapping the stored resource", () => {
    const document = createPresentation();
    const restored = new Y.Doc();
    try {
      const decoded = parseManifest(manifest(pdfAsset));
      expect(decoded.assets).toEqual([pdfAsset]);
      Y.applyUpdate(restored, Y.encodeStateAsUpdate(document));
      assertArchiveAssets(restored, decoded.assets);
      remapAssets(restored, new Map([[sourceId, restoredId]]));
      expect(JSON.parse(portableBoard(restored).toString("utf8"))).toMatchObject({
        layers: { deck: { activeSlide: 156, pdf: { src: `/api/assets/${restoredId}`, pageCount } } },
      });
    } finally {
      restored.destroy();
      document.destroy();
    }
  });

  it("checks MIME and page count without changing legacy WebP manifests", () => {
    const document = createPresentation();
    try {
      expect(parseManifest(manifest(imageAsset, ARCHIVE_VERSION)).assets).toEqual([imageAsset]);
      expect(() => parseManifest(manifest(pdfAsset, ARCHIVE_VERSION))).toThrow();
      expect(() => parseManifest(manifest({ ...pdfAsset, pageCount: 0 }))).toThrow();
      expect(() => assertArchiveAssets(document, [imageAsset])).toThrow();
      expect(() => assertArchiveAssets(document, [{ ...pdfAsset, pageCount: 156 }])).toThrow();
    } finally { document.destroy(); }
  });
});
