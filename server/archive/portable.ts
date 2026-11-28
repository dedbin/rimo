import * as Y from "yjs";

import { normalizeLayerOrder, parseLayer } from "../../lib/board/model";
import { boardImageAssetId, layerAssetSources } from "../../lib/board/asset-references";
import { PDF_PRESENTATION_TYPE } from "../../lib/board/presentations";
import { getRichTextJson } from "../../lib/board/rich-text/document";
import { FRAME_ORDER_ROOT, FRAME_ROOT, normalizeFrameOrder, parseFrame } from "../../lib/board/frames";
import type { BoardFrame } from "../../lib/board/frames";
import { LayerType } from "../../types/board-canvas";
import type { Layer } from "../../types/board-canvas";

import { invalidArchive, MAX_PORTABLE_BYTES } from "./format";
import type { ArchiveAsset } from "./format";

export function portableBoard(document: Y.Doc): Buffer {
  const layers = new Map<string, Layer>();
  for (const [id, value] of document.getMap("layers")) {
    const layer = value instanceof Y.Map ? parseLayer(value.toJSON()) : null;
    if (!layer) throw invalidArchive("В документе есть неподдерживаемый объект.");
    layers.set(id, layer);
  }
  const schemaVersion = document.getMap("meta").get("schemaVersion");
  if (schemaVersion !== 1 && schemaVersion !== 2) throw invalidArchive("Версия доски не поддерживается архивом.");
  const richText = schemaVersion === 2 ? Object.fromEntries([...layers].flatMap(([id, layer]) =>
    layer.type === LayerType.Text || layer.type === LayerType.Sticker ? [[id, getRichTextJson(document, id)]] : [],
  )) : undefined;
  const frames = new Map<string, BoardFrame>();
  if (schemaVersion === 2) {
    for (const [id, value] of document.getMap(FRAME_ROOT)) {
      const frame = value instanceof Y.Map ? parseFrame(value.toJSON()) : null;
      if (!frame) throw invalidArchive("В документе есть некорректная область страницы.");
      frames.set(id, frame);
    }
  }
  const result = Buffer.from(JSON.stringify({
    format: "rimo-portable-board", version: schemaVersion === 1 ? 1 : 2, schemaVersion,
    layerIds: normalizeLayerOrder(document.getArray<string>("layerIds").toArray(), layers),
    layers: Object.fromEntries(layers), ...(richText === undefined ? {} : { richText }),
    ...(frames.size ? { frames: Object.fromEntries(frames),
      frameIds: normalizeFrameOrder(document.getArray<string>(FRAME_ORDER_ROOT).toArray(), frames) } : {}),
  }), "utf8");
  if (result.byteLength > MAX_PORTABLE_BYTES) throw invalidArchive("JSON-представление доски слишком большое.");
  return result;
}

export function assertArchiveAssets(document: Y.Doc, assets: readonly ArchiveAsset[]): void {
  const available = new Map(assets.map((asset) => [asset.id, asset]));
  for (const value of document.getMap("layers").values()) {
    if (!(value instanceof Y.Map)) continue;
    const layer = parseAssetLayer(value);
    if (!layer) continue;
    const pdf = layer.type === LayerType.Presentation ? layer.pdf : undefined;
    const mimeType = pdf ? PDF_PRESENTATION_TYPE : "image/webp";
    for (const source of layerAssetSources(layer)) {
      const asset = available.get(assetId(source));
      if (!asset) throw invalidArchive("В архиве не хватает файла доски.");
      if (asset.mimeType !== mimeType || asset.pageCount !== pdf?.pageCount) {
        throw invalidArchive("Параметры файла не совпадают с документом доски.");
      }
    }
  }
}

export function remapAssets(document: Y.Doc, assets: ReadonlyMap<string, string>): void {
  const remap = (source: string) => {
    const newId = assets.get(assetId(source));
    if (!newId) throw invalidArchive("В архиве не хватает файла доски.");
    return `/api/assets/${newId}`;
  };
  document.transact(() => {
    for (const value of document.getMap("layers").values()) {
      if (!(value instanceof Y.Map)) continue;
      const layer = parseAssetLayer(value);
      if (layer?.type === LayerType.Image) value.set("src", remap(layer.src));
      if (layer?.type === LayerType.Presentation) {
        if (layer.pdf) value.set("pdf", { ...layer.pdf, src: remap(layer.pdf.src) });
        else value.set("slides", layer.slides.map(remap));
      }
    }
  });
}

function parseAssetLayer(value: Y.Map<unknown>): Layer | null {
  const type = value.get("type");
  if (type !== LayerType.Image && type !== LayerType.Presentation) return null;
  const layer = parseLayer(value.toJSON());
  if (!layer) throw invalidArchive("В документе есть некорректная ссылка на файл доски.");
  return layer;
}

function assetId(source: string): string {
  const id = boardImageAssetId(source);
  if (!id) throw invalidArchive("В документе есть некорректная ссылка на файл доски.");
  return id;
}
