import { useEffect, useState } from "react";

const MAX_SLIDER_VALUE = 1_000_000;

function sliderExtent(value: number): number {
  return Math.max(10, 10 ** Math.ceil(Math.log10(Math.max(1, Math.abs(value)))));
}

export function GraphParameterSlider({ name, value, onChange }: {
  name: string; value: number; onChange: (value: number) => void;
}) {
  const needed = sliderExtent(value);
  const [extent, setExtent] = useState(() => Math.min(needed, MAX_SLIDER_VALUE));
  const limit = Math.max(needed, extent);
  useEffect(() => {
    if (needed <= MAX_SLIDER_VALUE && needed > extent) setExtent(needed);
  }, [extent, needed]);
  if (limit > MAX_SLIDER_VALUE) return null;
  return <div className="ml-9 mr-2 flex items-center gap-2 pb-2 text-[10px] tabular-nums text-slate-500">
    <span aria-hidden="true">−{limit}</span>
    <input type="range" min={-limit} max={limit} step={limit / 100} value={value}
      className="h-6 min-w-0 flex-1 cursor-pointer accent-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
      aria-label={`Параметр ${name}`} onChange={(event) => onChange(event.currentTarget.valueAsNumber)} />
    <span aria-hidden="true">{limit}</span>
  </div>;
}
