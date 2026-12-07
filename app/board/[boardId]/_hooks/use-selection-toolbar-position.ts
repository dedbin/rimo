"use client";

import { useLayoutEffect, useRef, useState } from "react";
import type { Camera, XYWH } from "@/types/board-canvas";

export function useSelectionToolbarPosition(bounds: XYWH | null, camera: Camera) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number; maxWidth?: number }>({ left: 8, top: 72 });

  useLayoutEffect(() => {
    const toolbar = ref.current;
    if (!toolbar || !bounds) return;
    const parent = toolbar.offsetParent;
    const boardToolbar = parent?.querySelector("[data-board-toolbar]");
    const place = () => {
      const { width, height } = toolbar.getBoundingClientRect();
      const viewport = parent?.getBoundingClientRect();
      const parentX = viewport?.left ?? 0;
      const parentY = viewport?.top ?? 0;
      const leftEdge = (boardToolbar?.getBoundingClientRect().right ?? parentX) + 8;
      const rightEdge = (viewport?.right ?? window.innerWidth) - 8;
      const maxWidth = Math.max(0, rightEdge - leftEdge);
      const center = (bounds.x + bounds.width / 2) * camera.scale + camera.x + parentX;
      const above = bounds.y * camera.scale + camera.y + parentY - height - 12;
      const below = (bounds.y + bounds.height) * camera.scale + camera.y + parentY + 12;
      const left = Math.max(leftEdge, Math.min(center - width / 2, rightEdge - width)) - parentX;
      const top = Math.max(72, Math.min(above >= 72 ? above : below, window.innerHeight - height - 16)) - parentY;
      setPosition((current) => current.left === left && current.top === top && current.maxWidth === maxWidth
        ? current : { left, top, maxWidth });
    };
    place();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    observer?.observe(toolbar);
    if (boardToolbar) observer?.observe(boardToolbar);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => { observer?.disconnect(); window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); };
  }, [bounds, camera]);

  return { ref, position };
}
