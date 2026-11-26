import { Layer, LayerType } from "@/types/board-canvas";
import type { BoardDocument } from "@/lib/collaboration/document";
import { boardImageAssetId, layerAssetSources } from "./asset-references";
import { copyBoardImageAssets } from "./assets-client";
import type { BoardClipboard } from "./clipboard";

async function transferImages(boardId: string, layers: readonly Layer[], signal?: AbortSignal): Promise<Layer[]> {
  const ids = layers.flatMap(layerAssetSources).map((source) => {
    const id = boardImageAssetId(source);
    if (!id) throw new Error("В буфере есть неподдерживаемое изображение. Вставка отменена.");
    return id;
  });
  const assets = await copyBoardImageAssets(boardId, ids, signal);
  const transfer = (source: string) => assets.get(boardImageAssetId(source)!)!.url;
  return layers.map((layer) => {
    if (layer.type === LayerType.Image) return { ...layer, src: transfer(layer.src) };
    if (layer.type === LayerType.Presentation) {
      return layer.pdf
        ? { ...layer, pdf: { ...layer.pdf, src: transfer(layer.pdf.src) } }
        : { ...layer, slides: layer.slides.map(transfer) };
    }
    return layer;
  });
}

/** All assets must cross the destination ACL boundary before the single board transaction. */
export async function insertBoardClipboard(
  boardId: string, board: Pick<BoardDocument, "canEdit" | "insert">,
  clipboard: BoardClipboard, signal?: AbortSignal,
): Promise<string[]> {
  if (!board.canEdit || signal?.aborted || !clipboard.layers.length) return [];
  const layers = await transferImages(boardId, clipboard.layers, signal);
  if (signal?.aborted) return [];
  if (!board.canEdit) throw new Error("Право редактирования изменилось. Вставка отменена.");
  return board.insert(layers, clipboard.richText);
}
