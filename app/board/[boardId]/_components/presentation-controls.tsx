"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";

import { Hint } from "@/components/hint";
import { Button } from "@/components/ui/button";
import { useTranslation } from "@/hooks/use-translation";
import { useBoardRuntime } from "@/lib/collaboration/react";
import { LayerType, type PresentationLayer } from "@/types/board-canvas";

export function PresentationControls({ id, layer }: { id: string; layer: PresentationLayer }) {
  const { t } = useTranslation();
  const runtime = useBoardRuntime();
  const { activeSlide, slides } = layer;
  const previous = t("presentations.previous");
  const next = t("presentations.next");
  const goTo = t("presentations.choose");
  const setSlide = (resolve: (current: number) => number) => {
    const current = runtime.board.getLayer(id);
    if (current?.type !== LayerType.Presentation) return;
    const index = resolve(current.activeSlide);
    if (index === current.activeSlide || index < 0 || index >= current.slides.length) return;
    runtime.board.update([id], { activeSlide: index });
  };
  return <div className="flex items-center gap-0.5">
    <Hint label={previous}>
      <Button variant="ghost" size="icon" aria-label={previous} disabled={activeSlide === 0}
        onClick={() => setSlide((current) => current - 1)}>
        <ChevronLeft />
      </Button>
    </Hint>
    <select aria-label={goTo} title={goTo} value={activeSlide}
      className="h-9 cursor-pointer rounded-md border border-neutral-200 bg-white px-2 text-sm tabular-nums focus-visible:outline-2 focus-visible:outline-ring"
      onChange={(event) => { const index = Number(event.currentTarget.value); setSlide(() => index); }}>
      {slides.map((_, index) => <option key={index} value={index}>{index + 1} / {slides.length}</option>)}
    </select>
    <Hint label={next}>
      <Button variant="ghost" size="icon" aria-label={next} disabled={activeSlide === slides.length - 1}
        onClick={() => setSlide((current) => current + 1)}>
        <ChevronRight />
      </Button>
    </Hint>
  </div>;
}
