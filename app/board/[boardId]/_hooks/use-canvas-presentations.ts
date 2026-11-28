"use client";

import { useCallback, useRef, useState, type DragEvent, type MutableRefObject, type RefObject } from "react";
import { toast } from "sonner";

import { useTranslation } from "@/hooks/use-translation";
import { uploadBoardPresentation } from "@/lib/board/assets-client";
import { isEditingTarget, transferFiles } from "@/lib/board/clipboard";
import { MAX_PRESENTATION_TITLE_LENGTH, presentationFileMaxBytes, presentationFileType } from "@/lib/board/presentations";
import { useBoardRuntime } from "@/lib/collaboration/react";
import { pointerEventToCanvasPoint } from "@/lib/utils";
import { LayerType, type Camera, type Point, type XYWH } from "@/types/board-canvas";
import type { AssetSummary } from "@/types/service";
import { useBoardInsertion } from "./use-board-insertion";

interface Options {
  svgRef: RefObject<SVGSVGElement | null>;
  cameraRef: MutableRefObject<Camera>;
  animateCameraTo: (camera: Camera) => void;
  isCanvasIdle: () => boolean;
  canEdit: boolean;
}

function placePresentation(first: AssetSummary, viewport: XYWH, presentations: XYWH[], dropPoint?: Point): XYWH {
  const scale = Math.min(860 / first.width, 540 / first.height,
    viewport.width * 0.78 / first.width, viewport.height * 0.68 / first.height);
  const width = first.width * scale;
  const height = first.height * scale;
  const center = dropPoint ?? { x: viewport.x + viewport.width / 2, y: viewport.y + viewport.height / 2 };
  let x = center.x - width / 2;
  const y = center.y - height / 2;
  const gap = 40;
  for (const deck of presentations.sort((a, b) => a.x - b.x)) {
    if (y + height + gap > deck.y && y < deck.y + deck.height + gap &&
        x + width + gap > deck.x && x < deck.x + deck.width + gap) {
      x = deck.x + deck.width + gap;
    }
  }
  return { x, y, width, height };
}

function isFileDrag(transfer: DataTransfer): boolean {
  return transfer.types.includes("Files") || Array.from(transfer.items).some((item) => item.kind === "file");
}

function isCanvasTarget({ currentTarget, target }: DragEvent<SVGSVGElement>): boolean {
  return target instanceof Node && currentTarget.contains(target) && !isEditingTarget(target);
}

export function useCanvasPresentations({ svgRef, cameraRef, animateCameraTo, isCanvasIdle, canEdit }: Options) {
  const { t } = useTranslation();
  const runtime = useBoardRuntime();
  const runInsertion = useBoardInsertion();
  const uploadQueue = useRef<Promise<string[]>>();
  const dragDepth = useRef(0);
  const [dragging, setDragging] = useState(false);

  const measure = useCallback(() => ({
    width: svgRef.current?.clientWidth || window.innerWidth,
    height: svgRef.current?.clientHeight || window.innerHeight,
  }), [svgRef]);

  const importFile = useCallback(async (file: File, signal: AbortSignal, dropPoint?: Point): Promise<string[]> => {
    const type = presentationFileType(file.name, file.type);
    if (!type) throw new Error(t("presentations.unsupportedFile"));
    const maxBytes = presentationFileMaxBytes(type);
    if (file.size > maxBytes) throw new Error(t("presentations.fileTooLarge", { max: maxBytes / (1024 * 1024) }));
    const presentation = await uploadBoardPresentation(runtime.session.board.id, file, type, t("presentations.uploadError"), signal);
    if (signal.aborted || !runtime.board.canEdit) return [];
    const { x, y, scale } = cameraRef.current;
    const { width, height } = measure();
    const viewport = { x: -x / scale, y: -y / scale, width: width / scale, height: height / scale };
    const decks = [...runtime.board.getSnapshot().layers.values()].filter((layer) => layer.type === LayerType.Presentation);
    const title = file.name.replace(/\.(pdf|pptx)$/i, "").trim().slice(0, MAX_PRESENTATION_TITLE_LENGTH);
    const first = presentation.pdf ? presentation.pdf.asset : presentation.slides[0];
    const pages = presentation.pdf
      ? { pdf: { src: first.url, pageCount: presentation.pdf.pageCount } }
      : { slides: presentation.slides.map((asset) => asset.url) };
    return runtime.board.insert([{
      ...placePresentation(first, viewport, decks, dropPoint), ...pages, type: LayerType.Presentation,
      title: title || t("presentations.untitled"), activeSlide: 0,
    }]);
  }, [cameraRef, measure, runtime, t]);

  const importPresentations = useCallback(async (files: readonly File[], dropPoint?: Point): Promise<void> => {
    if (!canEdit || !files.length) return;
    const previous = uploadQueue.current;
    const startCamera = cameraRef.current;
    const fallback = t("presentations.uploadError");
    const job = runInsertion(async (signal) => {
      // A second paste or drop can arrive while the converter is still working.
      await previous;
      if (signal.aborted || !runtime.board.canEdit) return [];
      const progress = toast.loading(t("presentations.uploading"));
      const ids: string[] = [];
      try {
        for (const file of files) {
          if (signal.aborted || !runtime.board.canEdit) break;
          const imported = await importFile(file, signal, dropPoint).catch((error: unknown) => {
            if (!signal.aborted) toast.error(error instanceof Error ? error.message : fallback, {
              description: files.length > 1 ? file.name : undefined,
            });
            return [];
          });
          ids.push(...imported);
        }
        return ids.slice(0, 1);
      } finally { toast.dismiss(progress); }
    }, fallback);
    uploadQueue.current = job;
    const [id] = await job;
    const layer = id ? runtime.board.getLayer(id) : undefined;
    if (layer?.type !== LayerType.Presentation || !runtime.board.canEdit || dropPoint ||
        cameraRef.current !== startCamera || !isCanvasIdle()) return;
    const { width, height } = measure();
    const scale = Math.max(0.1, Math.min(Math.max(1, cameraRef.current.scale),
      width * 0.78 / layer.width, height * 0.68 / layer.height));
    animateCameraTo({
      scale, x: width / 2 - (layer.x + layer.width / 2) * scale, y: height / 2 - (layer.y + layer.height / 2) * scale,
    });
  }, [animateCameraTo, cameraRef, canEdit, importFile, isCanvasIdle, measure, runInsertion, runtime, t]);

  return {
    importPresentations,
    dropHint: dragging && canEdit ? t("presentations.drop") : null,
    dropHandlers: {
      onDragEnterCapture(event: DragEvent<SVGSVGElement>) {
        if (!isCanvasTarget(event) || !isFileDrag(event.dataTransfer)) return;
        event.preventDefault();
        if (canEdit && ++dragDepth.current === 1) setDragging(true);
      },
      onDragOverCapture(event: DragEvent<SVGSVGElement>) {
        if (!isCanvasTarget(event) || !isFileDrag(event.dataTransfer)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = canEdit ? "copy" : "none";
      },
      onDragLeaveCapture(event: DragEvent<SVGSVGElement>) {
        if (isCanvasTarget(event) && dragDepth.current > 0 && --dragDepth.current === 0) setDragging(false);
      },
      onDropCapture(event: DragEvent<SVGSVGElement>) {
        dragDepth.current = 0;
        setDragging(false);
        if (!isCanvasTarget(event)) return;
        const files = transferFiles(event.dataTransfer);
        if (!files.length && !isFileDrag(event.dataTransfer)) return;
        event.preventDefault();
        if (!canEdit) return;
        const presentations = files.filter((file) => presentationFileType(file.name, file.type));
        if (!presentations.length) {
          toast.error(t("presentations.unsupportedFile"));
          return;
        }
        event.stopPropagation();
        const point = pointerEventToCanvasPoint(event.clientX, event.clientY, cameraRef.current, event.currentTarget);
        void importPresentations(presentations, point);
      },
    },
  };
}
