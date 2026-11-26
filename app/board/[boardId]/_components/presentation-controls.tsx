"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";

import { Hint } from "@/components/hint";
import { Button } from "@/components/ui/button";
import { useTranslation } from "@/hooks/use-translation";
import { MAX_PRESENTATION_SLIDES, presentationPageCount } from "@/lib/board/presentations";
import { useBoardRuntime } from "@/lib/collaboration/react";
import { LayerType, type PresentationLayer } from "@/types/board-canvas";

export function PresentationControls({ id, layer }: { id: string; layer: PresentationLayer }) {
  const { t } = useTranslation();
  const runtime = useBoardRuntime();
  const { activeSlide } = layer;
  const total = presentationPageCount(layer);
  const previous = t("presentations.previous");
  const next = t("presentations.next");
  const goTo = t("presentations.choose");
  const setSlide = (resolve: (current: number) => number) => {
    const current = runtime.board.getLayer(id);
    if (current?.type !== LayerType.Presentation) return;
    const index = resolve(current.activeSlide);
    if (!Number.isInteger(index) || index === current.activeSlide || index < 0 || index >= presentationPageCount(current)) return;
    runtime.board.update([id], { activeSlide: index });
  };
  return <div className="flex items-center gap-0.5">
    <Hint label={previous}>
      <Button variant="ghost" size="icon" aria-label={previous} disabled={activeSlide === 0}
        onClick={() => setSlide((current) => current - 1)}>
        <ChevronLeft />
      </Button>
    </Hint>
    {total > MAX_PRESENTATION_SLIDES ? (
      <div className="flex items-center gap-1.5 text-sm tabular-nums">
        <input key={`${id}:${activeSlide}`} type="number" inputMode="numeric" min={1} max={total}
          aria-label={goTo} title={goTo} defaultValue={activeSlide + 1}
          className="h-9 w-20 rounded-md border border-neutral-200 bg-white px-2 focus-visible:outline-2 focus-visible:outline-ring"
          onBlur={({ currentTarget }) => {
            const index = currentTarget.valueAsNumber - 1;
            currentTarget.value = String(activeSlide + 1);
            setSlide(() => index);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            event.currentTarget.blur();
          }} />
        <span className="text-neutral-500">/ {total}</span>
      </div>
    ) : (
      <select aria-label={goTo} title={goTo} value={activeSlide}
        className="h-9 cursor-pointer rounded-md border border-neutral-200 bg-white px-2 text-sm tabular-nums focus-visible:outline-2 focus-visible:outline-ring"
        onChange={(event) => { const index = Number(event.currentTarget.value); setSlide(() => index); }}>
        {Array.from({ length: total }, (_, index) => <option key={index} value={index}>{index + 1} / {total}</option>)}
      </select>
    )}
    <Hint label={next}>
      <Button variant="ghost" size="icon" aria-label={next} disabled={activeSlide === total - 1}
        onClick={() => setSlide((current) => current + 1)}>
        <ChevronRight />
      </Button>
    </Hint>
  </div>;
}
