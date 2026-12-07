"use client";

import {
  Circle,
  MousePointer2,
  Redo2,
  Square,
  StickyNote,
  Type,
  Undo2,
  Image as ImageIcon,
  ZoomIn, 
  ZoomOut,
  EraserIcon,
  Crosshair,
  ChartSpline
} from "lucide-react";
import { ToolButton } from "./tool-button";
import { PenTool } from "./pen-tool";
import { LineTool } from "./line-tool";
import { PresentationUpload } from "./presentation-upload";
import {
  BoardCanvasMode,
  BoardCanvasState,
  Camera,
  Color,
  LayerType
} from "@/types/board-canvas";
import { useTranslation } from "@/hooks/use-translation";
import styles from "./toolbar.module.css";

interface BoardToolbarProps {
  canvasState: BoardCanvasState;
  activateTool: (canvasState: BoardCanvasState) => void;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  selectedPenSize: number;
  selectedPenColor: Color;
  onPenColorChange: (color: Color) => void;
  onPenSizeChange: (size: number) => void;
  onImageUpload: (file: File) => Promise<void>;
  onPresentationUpload: (file: File) => Promise<void>;
  camera: Camera;
  animateCameraTo: (camera: Camera) => void;
  readOnly?: boolean;
}

export const BoardToolbar = ({
  canvasState,
  activateTool,
  undo,
  redo,
  canUndo,
  canRedo,
  onPenSizeChange,
  selectedPenSize,
  selectedPenColor,
  onPenColorChange,
  onImageUpload,
  onPresentationUpload,
  camera,
  animateCameraTo,
  readOnly = false
}: BoardToolbarProps) => {
  const { t } = useTranslation();
  const laser = <ToolButton label="Лазерная указка" icon={Crosshair}
    isActive={canvasState.mode === BoardCanvasMode.Laser}
    onClick={() => activateTool({ mode: BoardCanvasMode.Laser })} />;

  if (readOnly) return <div data-board-toolbar className={styles.toolbar}>
    <div className={`${styles.tools} rounded-md bg-white shadow-md`}>
      <ToolButton label={t("toolbar.select")} icon={MousePointer2}
        isActive={canvasState.mode === BoardCanvasMode.None}
        onClick={() => activateTool({ mode: BoardCanvasMode.None })} />
      {laser}
    </div>
  </div>;

  return (
    <div data-board-toolbar className={styles.toolbar}>
      <div className={`${styles.tools} bg-white rounded-md shadow-md`}>
        <ToolButton
          label={t("toolbar.select")}
          icon={MousePointer2}
          onClick={() => activateTool({ mode: BoardCanvasMode.None })}
          isActive={
            [
              BoardCanvasMode.None,
              BoardCanvasMode.Translating,
              BoardCanvasMode.SelectionNet,
              BoardCanvasMode.Pressing,
              BoardCanvasMode.Resizing,
              BoardCanvasMode.Panning
            ].includes(canvasState.mode)
          }
        />

        <ToolButton
          label={`${t("toolbar.text")} (Ctrl+T)`}
          icon={Type}
          onClick={() =>
            activateTool({
              mode: BoardCanvasMode.Inserting,
              layerType: LayerType.Text,
            })
          }
          isActive={
            canvasState.mode === BoardCanvasMode.Inserting &&
            canvasState.layerType === LayerType.Text
          }
        />

        <div className={styles.pen}>
          <PenTool active={canvasState.mode === BoardCanvasMode.Pencil} color={selectedPenColor} size={selectedPenSize}
            onActivate={() => activateTool({ mode: BoardCanvasMode.Pencil })}
            onColorChange={onPenColorChange} onSizeChange={onPenSizeChange} />
        </div>

        {laser}

        <ToolButton
          label={`${t("toolbar.eraser")} (Ctrl+E)`}
          icon={EraserIcon}
          isActive={canvasState.mode === BoardCanvasMode.Eraser}
          onClick={() =>
            activateTool({
              mode: BoardCanvasMode.Eraser,
            })
          }
        />

        <ToolButton
          label={`${t("toolbar.stickers")} (Ctrl+S)`}
          icon={StickyNote}
          onClick={() =>
            activateTool({
              mode: BoardCanvasMode.Inserting,
              layerType: LayerType.Sticker,
            })
          }
          isActive={
            canvasState.mode === BoardCanvasMode.Inserting &&
            canvasState.layerType === LayerType.Sticker
          }
        />

        <ToolButton
          label={`${t("toolbar.rectangle")} (Ctrl+R)`}
          icon={Square}
          onClick={() =>
            activateTool({
              mode: BoardCanvasMode.Inserting,
              layerType: LayerType.Rectangle,
            })
          }
          isActive={
            canvasState.mode === BoardCanvasMode.Inserting &&
            canvasState.layerType === LayerType.Rectangle
          }
        />

        <ToolButton
          label={`${t("toolbar.ellipse")} (Ctrl+O)`}
          icon={Circle}
          onClick={() =>
            activateTool({
              mode: BoardCanvasMode.Inserting,
              layerType: LayerType.Ellipse,
            })
          }
          isActive={
            canvasState.mode === BoardCanvasMode.Inserting &&
            canvasState.layerType === LayerType.Ellipse
          }
        />

        <LineTool canvasState={canvasState} activateTool={activateTool} />

        <ToolButton label="График" icon={ChartSpline}
          onClick={() => activateTool({ mode: BoardCanvasMode.Inserting, layerType: LayerType.Graph })}
          isActive={canvasState.mode === BoardCanvasMode.Inserting && canvasState.layerType === LayerType.Graph} />

        <ToolButton
          label={t("toolbar.image")}
          icon={ImageIcon}
          onClick={() => {
            const input = document.createElement("input");
            input.type = "file";
            input.accept = "image/*";

            input.onchange = async () => {
              const file = input.files?.[0];
              if (!file) return;

              await onImageUpload(file);
            };

            input.click();
          }}
        />
        <PresentationUpload onUpload={onPresentationUpload} />
      </div>

      <div className={`${styles.actions} bg-white rounded-md shadow-md`}>
        <ToolButton
          label={`${t("toolbar.zoomIn")}`}
          icon={ZoomIn}
          onClick={() => {
            const scale = Math.min(camera.scale * 1.1, 4);
            animateCameraTo({
              ...camera,
              scale,
              x: camera.x - ((window.innerWidth / 2 - camera.x) * (scale / camera.scale - 1)),
              y: camera.y - ((window.innerHeight / 2 - camera.y) * (scale / camera.scale - 1)),
            });
          }}
        />
        <ToolButton
          label={`${t("toolbar.zoomOut")}`}
          icon={ZoomOut}
          onClick={() => {
            const scale = Math.max(camera.scale * 0.9, 0.1);
            animateCameraTo({
              ...camera,
              scale,
              x: camera.x - ((window.innerWidth / 2 - camera.x) * (scale / camera.scale - 1)),
              y: camera.y - ((window.innerHeight / 2 - camera.y) * (scale / camera.scale - 1)),
            });
          }}
        />
        <ToolButton
          label={`${t("toolbar.undo")} (Ctrl+Z)`}
          icon={Undo2}
          onClick={undo}
          isDisabled={!canUndo}
        />
        <ToolButton
          label={`${t("toolbar.redo")} (Ctrl+Y)`}
          icon={Redo2}
          onClick={redo}
          isDisabled={!canRedo}
        />
      </div>
    </div>
  );
};

export const BoardToolbarSkeleton = () => {
  return (
    <div className={styles.toolbar}>
      <div className={`${styles.tools} bg-white rounded-md shadow-md`}>
        {[...Array(6)].map((_, i) => (
          <div
            key={`tool-skel-${i}`}
            className="h-8 w-8 bg-muted animate-pulse rounded"
          />
        ))}
      </div>
      <div className={`${styles.actions} bg-white rounded-md shadow-md`}>
        {[...Array(4)].map((_, i) => (
          <div
            key={`action-skel-${i}`}
            className="h-8 w-8 bg-muted animate-pulse rounded"
          />
        ))}
      </div>
    </div>
  );
};
