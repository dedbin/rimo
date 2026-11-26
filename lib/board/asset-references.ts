import { LayerType, type Layer } from "../../types/board-canvas";

const ASSET_PREFIX = "/api/assets/";
export const BOARD_ASSET_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function boardImageAssetId(source: unknown): string | null {
  if (typeof source !== "string" || !source.startsWith(ASSET_PREFIX)) return null;
  const id = source.slice(ASSET_PREFIX.length);
  return BOARD_ASSET_ID.test(id) ? id.toLowerCase() : null;
}

export function layerAssetSources(layer: Layer): readonly string[] {
  if (layer.type === LayerType.Image) return [layer.src];
  if (layer.type === LayerType.Presentation) return layer.pdf ? [layer.pdf.src] : layer.slides;
  return [];
}
