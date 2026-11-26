"use client";

import { Layer, LayerType } from "@/types/board-canvas";
import type { XYWH } from "@/types/board-canvas";
import { useLayer } from "@/lib/collaboration/react";
import { memo } from "react";
import { Rectangle } from "./rectangle";
import { Ellipse } from "./ellipse";
import { Text } from "./text";
import { Sticker } from "./sticker";
import { Path } from "./path";
import { Image } from "./image";
import { PresentationLayerView } from "./presentation-layer";
import { LinkPreview } from "./link-preview";
import { Line } from "./line";
import { rgbToCss } from "@/lib/utils";
import { GraphBlock } from "@/components/board-graph/block";

interface LayerPreviewProps {
  id: string;
  onLayerPointerDown: (e: React.PointerEvent, id: string) => void;
  selectionColor?: string;
  layerOverride?: Layer;
  viewport?: XYWH;
}

export const LayerPreview: React.FC<LayerPreviewProps> = memo(
  ({ id, onLayerPointerDown, selectionColor, layerOverride, viewport }) => {
    const storedLayer = useLayer(id);
    const layer = layerOverride ?? storedLayer;
    if (!layer) return null;

    switch (layer.type) {
      case LayerType.Graph:
        return <GraphBlock id={id} layer={layer} onPointerDown={onLayerPointerDown} selectionColor={selectionColor} />;
      case LayerType.Line:
        return <Line id={id} layer={layer} onPointerDown={onLayerPointerDown}
          selectionColor={selectionColor} viewport={viewport} />;
      case LayerType.Text:
        return (
          <Text
            id={id}
            layer={layer}
            onPointerDown={onLayerPointerDown}
            selectionColor={selectionColor}
          />
        );
      case LayerType.Ellipse:
        return (
          <Ellipse
            id={id}
            layer={layer}
            onPointerDown={onLayerPointerDown}
            selectionColor={selectionColor}
          />
        );
      case LayerType.Rectangle:
        return (
          <Rectangle
            id={id}
            layer={layer}
            onPointerDown={onLayerPointerDown}
            selectionColor={selectionColor}
          />
        );
      case LayerType.Sticker:
        return (
          <Sticker
            id={id}
            layer={layer}
            onPointerDown={onLayerPointerDown}
            selectionColor={selectionColor}
          />
        );
      case LayerType.Path:
        return (
             <Path
                points={layer.points}
                onPointerDown={(e) => onLayerPointerDown(e, id)}
                x={layer.x}
                y={layer.y}
                fill={layer.fill ? rgbToCss(layer.fill) : "#000"}
                stroke={selectionColor}
                size={layer.size ?? 16}
            />
        );
      case LayerType.Image:
        return (
          <Image
            id={id}
            layer={layer}
            onPointerDown={onLayerPointerDown}
            selectionColor={selectionColor}
            alt={`Превью слоя ${id}`}
          />
        );
      case LayerType.Presentation:
        return <PresentationLayerView id={id} layer={layer}
          onPointerDown={onLayerPointerDown} selectionColor={selectionColor} />;
      case LayerType.LinkPreview:
        return (
          <LinkPreview
            id={id}
            layer={layer}
            onPointerDown={onLayerPointerDown}
            selectionColor={selectionColor}
          />
        );

      default:
        console.warn(`Unknown layer type: ${(layer as Layer).type}`);
        return null;
    }
  }
);

LayerPreview.displayName = "LayerPreview";
