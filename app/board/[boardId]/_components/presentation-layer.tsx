"use client";

import { Presentation } from "lucide-react";
import type { PointerEvent } from "react";

import { useTranslation } from "@/hooks/use-translation";
import { presentationPageCount, presentationPageSource } from "@/lib/board/presentations";
import { LayerType, type PresentationLayer } from "@/types/board-canvas";
import { Image } from "./image";

interface Props {
  id: string;
  layer: PresentationLayer;
  onPointerDown: (event: PointerEvent, id: string) => void;
  selectionColor?: string;
}

export function PresentationLayerView({ id, layer, onPointerDown, selectionColor }: Props) {
  const { t } = useTranslation();
  const { x, y, width, height, title, activeSlide } = layer;
  const src = presentationPageSource(layer);
  const total = presentationPageCount(layer);
  const page = t("presentations.page", { current: activeSlide + 1, total });
  const feedback = layer.pdf ? {
    loading: t("presentations.loadingPage"),
    error: t("presentations.pageError"),
    retry: t("presentations.retryPage"),
  } : undefined;
  return <g data-presentation-slide={activeSlide + 1}>
    <title>{title}</title>
    <rect x={x} y={y} width={width} height={height} fill="#fff" stroke="#d4d4d4" />
    <Image key={src} id={id} layer={{ type: LayerType.Image, x, y, width, height, src }}
      onPointerDown={onPointerDown} selectionColor={selectionColor} alt={`${title}. ${page}`} feedback={feedback} />
    <foreignObject x={x} y={y + height + 5} width={width} height={25} pointerEvents="none" aria-hidden="true">
      <div className="inline-flex max-w-full items-center gap-2 rounded-md border border-neutral-200 bg-white px-2 py-0.5 text-xs text-neutral-700">
        <Presentation className="size-3.5 shrink-0 text-emerald-700" />
        <span className="truncate font-medium">{title}</span>
        <span className="shrink-0 tabular-nums text-neutral-500">{activeSlide + 1} / {total}</span>
      </div>
    </foreignObject>
  </g>;
}
