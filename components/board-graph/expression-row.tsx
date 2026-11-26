"use client";

import { useMemo } from "react";
import { Eye, EyeOff, Plus, SlidersHorizontal, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { GraphExpressionCompilation } from "@/lib/board/graph/expression";
import { MAX_GRAPH_FORMULA_LENGTH } from "@/lib/board/graph/model";
import { renderSafeMath } from "@/lib/board/rich-text/math";
import { cn } from "@/lib/utils";
import type { GraphExpression } from "@/types/board-canvas";
import { GraphParameterSlider } from "./parameter-slider";

interface GraphExpressionRowProps {
  readonly id: string;
  readonly index: number;
  readonly expression: GraphExpression;
  readonly compiled: GraphExpressionCompilation;
  readonly autoFocus: boolean;
  readonly canAdd: boolean;
  onInputRef: (input: HTMLInputElement | null) => void;
  onFocus: () => void;
  onChange: (patch: Partial<GraphExpression>) => void;
  onRemove: () => void;
  onSubmit: () => void;
  onAddParameter: (name: string) => void;
}

export function GraphExpressionRow({ id, index, expression, compiled, autoFocus, canAdd,
  onInputRef, onFocus, onChange, onRemove, onSubmit, onAddParameter }: GraphExpressionRowProps) {
  const math = useMemo(() => {
    if (!compiled.ok) return null;
    try {
      return renderSafeMath(compiled.format(), false);
    } catch {
      return null;
    }
  }, [compiled]);
  const parameter = compiled.ok && compiled.kind === "parameter" ? compiled : null;
  const error = expression.formula.trim() && !compiled.ok ? compiled : null;
  const errorId = `graph-expression-error-${id}`;
  const number = index + 1;

  return <li data-graph-expression-id={id} className="group/row px-2 first:rounded-t-lg last:rounded-b-lg focus-within:bg-slate-50/80">
    <div className="flex min-h-[48px] items-center gap-0.5">
      {parameter ? <span className="flex size-7 shrink-0 items-center justify-center text-slate-500" aria-hidden="true">
        <SlidersHorizontal className="size-3.5" />
      </span> : <label className="relative flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md hover:bg-slate-100 focus-within:ring-2 focus-within:ring-blue-500"
        title={`Цвет графика ${number}`}>
        <span aria-hidden="true" className={cn("size-3.5 rounded-full ring-1 ring-black/10", !expression.visible && "opacity-35")}
          style={{ backgroundColor: expression.color }} />
        <input type="color" aria-label={`Цвет графика ${number}`} value={expression.color}
          className="absolute inset-0 size-full cursor-pointer opacity-0"
          onChange={(event) => onChange({ color: event.target.value })} />
      </label>}
      <div className="grid min-w-0 flex-1 items-stretch">
        <input ref={onInputRef} aria-label={`Формула ${number}`} value={expression.formula} autoFocus={autoFocus}
          placeholder="y = x^2" autoComplete="off" spellCheck={false} autoCapitalize="off" enterKeyHint="next"
          maxLength={MAX_GRAPH_FORMULA_LENGTH} aria-invalid={!!error} aria-describedby={error ? errorId : undefined}
          className={cn("peer col-start-1 row-start-1 min-h-10 min-w-0 rounded-md border border-transparent bg-transparent px-2 font-mono text-base outline-none selection:bg-blue-100 selection:text-slate-900 placeholder:text-slate-500 focus:border-blue-200 focus:bg-white focus:text-slate-900 focus:ring-2 focus:ring-blue-100",
            math ? "text-transparent" : "text-slate-900", error && "focus:border-rose-300 focus:ring-rose-50")}
          onFocus={onFocus}
          onChange={(event) => onChange({ formula: event.currentTarget.value })}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            if (compiled.ok && canAdd) onSubmit();
          }} />
        {math && <span className={cn("pointer-events-none col-start-1 row-start-1 flex min-w-0 items-center overflow-hidden whitespace-nowrap px-2 py-2 text-[16px] text-slate-900 peer-focus:invisible forced-colors:hidden",
          !parameter && !expression.visible && "text-slate-500")}
          aria-hidden="true" dangerouslySetInnerHTML={{ __html: math }} />}
      </div>
      {!parameter && <Button type="button" variant="ghost" className="size-7 text-slate-500 hover:text-slate-800" size="icon"
        aria-label={`${expression.visible ? "Скрыть" : "Показать"} график ${number}`}
        aria-pressed={expression.visible} title={expression.visible ? "Скрыть график" : "Показать график"}
        onClick={() => onChange({ visible: !expression.visible })}>
        {expression.visible ? <Eye className="size-3.5" /> : <EyeOff className="size-3.5" />}
      </Button>}
      <Button type="button" variant="ghost" className="size-7 text-slate-500 hover:bg-rose-50 hover:text-rose-700 [@media(hover:hover)]:opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100 focus-visible:opacity-100" size="icon"
        aria-label={`Удалить формулу ${number}`} title="Удалить формулу" onClick={onRemove}><X className="size-3.5" /></Button>
    </div>
    {error && <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 pb-2 pl-9 pr-1 text-xs">
      <p id={errorId} className="leading-relaxed text-rose-700" aria-live="polite">{error.error}</p>
      {canAdd && error.missingParameter && <Button type="button" size="sm" variant="ghost"
        className="h-6 px-1 text-xs text-blue-700 hover:bg-blue-50 hover:text-blue-800"
        onClick={() => onAddParameter(error.missingParameter!)}><Plus className="size-3" />Добавить {error.missingParameter}</Button>}
    </div>}
    {parameter?.literal && <GraphParameterSlider key={parameter.name} name={parameter.name} value={parameter.value}
      onChange={(value) => onChange({ formula: `${parameter.name} = ${value}` })} />}
  </li>;
}
