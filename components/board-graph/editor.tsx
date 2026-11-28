"use client";

import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Move, Plus, Settings2, Sigma, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { compileGraphPlan } from "@/lib/board/graph/expression";
import { MAX_GRAPH_EXPRESSIONS, MAX_GRAPH_FORMULA_LENGTH, sortedGraphExpressions } from "@/lib/board/graph/model";
import type { BoardDocument } from "@/lib/collaboration/document";
import { useBoardRuntime, useLayer } from "@/lib/collaboration/react";
import { cn } from "@/lib/utils";
import { LayerType } from "@/types/board-canvas";
import type { GraphSettings } from "@/types/board-canvas";
import { GraphExpressionRow } from "./expression-row";
import { GraphFormulaTools } from "./formula-tools";
import type { FormulaTool } from "./formula-tools";
import { useGraphEditor } from "./provider";
import { GraphViewportControls } from "./viewport-controls";

interface PanelProps {
  readonly id: string;
  readonly graph: GraphSettings;
  readonly board: BoardDocument;
  readonly navigating: boolean;
  toggleNavigation: () => void;
  close: () => void;
}

interface SelectionRequest {
  readonly id: string;
  readonly source: string;
  readonly start: number;
  readonly end: number;
}

function GraphPanel({ id, graph, board, navigating, toggleNavigation, close }: PanelProps) {
  const { expressions } = graph;
  const rows = useMemo(() => sortedGraphExpressions({ expressions }), [expressions]);
  const plan = useMemo(() => compileGraphPlan(rows), [rows]);
  const [lastAdded, setLastAdded] = useState<string | null>(null);
  const [lastFocused, setLastFocused] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<"axes" | "tools" | null>(null);
  const [selection, setSelection] = useState<SelectionRequest | null>(null);
  const [toolError, setToolError] = useState(false);
  const inputs = useRef(new Map<string, HTMLInputElement>());
  const axesId = useId();
  const toolsId = useId();
  const canAdd = rows.length < MAX_GRAPH_EXPRESSIONS;
  const activeId = lastFocused && Object.hasOwn(expressions, lastFocused) ? lastFocused : null;
  const visibleCount = rows.filter(([rowId, expression]) => {
    const compiled = plan.get(rowId);
    return expression.visible && compiled?.ok && compiled.kind !== "parameter";
  }).length;

  useLayoutEffect(() => {
    if (!selection) return;
    const input = inputs.current.get(selection.id);
    if (input?.value !== selection.source) return;
    input.focus();
    input.setSelectionRange(selection.start, selection.end);
  }, [selection]);

  const add = (formula = "") => {
    const rowId = board.addGraphExpression(id, { formula });
    if (rowId) {
      if (expanded === "axes") setExpanded(null);
      setLastAdded(rowId);
    }
    return rowId;
  };

  const insert = ({ prefix, suffix, placeholder }: FormulaTool) => {
    const input = activeId ? inputs.current.get(activeId) : undefined;
    const source = input?.value ?? "";
    const start = input?.selectionStart ?? source.length;
    const end = input?.selectionEnd ?? start;
    const selected = source.slice(start, end);
    const body = placeholder ? selected || placeholder : "";
    const next = source.slice(0, start) + prefix + body + suffix + source.slice(end);
    if (next.length > MAX_GRAPH_FORMULA_LENGTH) {
      setToolError(true);
      return;
    }
    setToolError(false);
    const rowId = activeId ?? add(next);
    if (!rowId) return;
    if (activeId) board.updateGraphExpression(id, activeId, { formula: next });
    const caret = start + prefix.length;
    setSelection({ id: rowId, source: next, start: caret, end: caret + body.length });
  };

  return <aside aria-label="Редактор графика" data-board-graph-editor="true"
    className="absolute right-3 top-20 z-30 flex max-h-[calc(100dvh-11rem)] w-[340px] max-w-[calc(100vw-24px)] touch-pan-y flex-col overflow-hidden rounded-[14px] border border-slate-200 bg-white text-slate-900 shadow-[0_12px_40px_-12px_rgba(15,23,42,0.28)] max-sm:top-auto max-sm:bottom-16 max-sm:max-h-[45dvh] max-sm:w-[calc(100vw-24px)]"
    onPointerDown={(event) => event.stopPropagation()}
    onKeyDown={(event) => {
      event.stopPropagation();
      if (event.key === "Escape" && !event.nativeEvent.isComposing) {
        event.preventDefault();
        if (navigating) toggleNavigation();
        else close();
      }
    }}>
    <header className="flex shrink-0 items-center gap-0.5 border-b border-slate-100 py-2 pl-4 pr-2.5">
      <h2 className="mr-auto text-sm font-semibold">Графики</h2>
      <Button type="button" variant="ghost" size="icon" aria-pressed={navigating} onClick={toggleNavigation}
        className={cn("size-8 text-slate-600", navigating && "bg-blue-50 text-blue-700 hover:bg-blue-100 hover:text-blue-800")}
        aria-label="Двигать оси" title="Двигать оси и менять масштаб"><Move /></Button>
      <Button type="button" variant="ghost" size="icon" aria-expanded={expanded === "axes"} aria-controls={axesId}
        className={cn("size-8 text-slate-600", expanded === "axes" && "bg-slate-100 text-slate-900")}
        aria-label="Область и сетка" title="Область и сетка"
        onClick={() => setExpanded((current) => current === "axes" ? null : "axes")}><Settings2 /></Button>
      <span className="mx-0.5 h-4 w-px bg-slate-200" aria-hidden="true" />
      <Button type="button" variant="ghost" size="icon" className="size-8 text-slate-600"
        aria-label="Закрыть редактор графика" title="Закрыть редактор графика" onClick={close}><X /></Button>
    </header>
    <div className="min-h-0 overflow-y-auto overscroll-contain">
      <div hidden={expanded === "axes"}>
        {visibleCount > MAX_GRAPH_EXPRESSIONS && <p role="status" className="mx-3 mt-2 rounded-md bg-amber-50 px-2.5 py-2 text-xs text-amber-900">
          На графике видны первые {MAX_GRAPH_EXPRESSIONS} выражений. Скройте лишние.
        </p>}
        {rows.length ? <ol className="divide-y divide-slate-100 px-1.5 py-1.5">
          {rows.map(([rowId, expression], index) => <GraphExpressionRow key={rowId} id={rowId} index={index}
            expression={expression} compiled={plan.get(rowId)!} canAdd={canAdd} autoFocus={lastAdded === rowId}
            onInputRef={(input) => { if (input) inputs.current.set(rowId, input); else inputs.current.delete(rowId); }}
            onFocus={() => { setLastFocused(rowId); setToolError(false); }}
            onChange={(patch) => { setToolError(false); board.updateGraphExpression(id, rowId, patch); }}
            onRemove={() => board.removeGraphExpression(id, rowId)} onSubmit={() => add()}
            onAddParameter={(name) => add(`${name} = 1`)} />)}
        </ol> : <p className="px-4 py-5 text-sm text-slate-500">Добавьте формулу, чтобы построить график.</p>}
        {toolError && <p role="status" className="px-4 pb-2 text-xs text-rose-700">Формула длиннее {MAX_GRAPH_FORMULA_LENGTH} символов.</p>}
        {navigating && <p role="status" className="mx-3 mb-2 rounded-md bg-blue-50 px-2.5 py-1.5 text-xs text-blue-800">
          Тяните график, чтобы сдвинуть оси. Колесо меняет масштаб.
        </p>}
      </div>
      <section id={axesId} aria-label="Управление осями графика" hidden={expanded !== "axes"}>
        <div className="space-y-2 border-t border-slate-100 px-3 pb-2 pt-3">
          <GraphViewportControls viewport={graph.viewport} onChange={(viewport) => board.updateGraphSettings(id, { viewport })} />
          <label className="flex min-h-8 cursor-pointer items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" className="size-4 accent-blue-600" checked={graph.showGrid}
              onChange={(event) => board.updateGraphSettings(id, { showGrid: event.currentTarget.checked })} />
            Показывать сетку
          </label>
        </div>
      </section>
    </div>
    <section id={toolsId} aria-label="Вставка в формулу" hidden={expanded !== "tools"}
      className="max-h-[24dvh] shrink-0 overflow-y-auto overscroll-contain">
      <GraphFormulaTools canInsert={canAdd || !!activeId} canAdd={canAdd} onInsert={insert} onAdd={add} />
    </section>
    <footer className="flex shrink-0 items-center gap-2 border-t border-slate-100 bg-slate-50/70 px-3 py-2.5">
      <Button type="button" variant="ghost" size="sm" disabled={!canAdd} aria-label="Добавить формулу"
        className="bg-blue-50 text-blue-700 hover:bg-blue-100 hover:text-blue-800" onClick={() => add()}><Plus />Формула</Button>
      <Button type="button" variant="ghost" size="sm" aria-label="Знаки и примеры" aria-controls={toolsId}
        aria-expanded={expanded === "tools"} className={cn("text-slate-600", expanded === "tools" && "bg-slate-100 text-slate-900")}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => setExpanded((current) => current === "tools" ? null : "tools")}><Sigma />Вставка</Button>
      {!canAdd && <span role="status" className="ml-auto text-xs text-slate-500">До {MAX_GRAPH_EXPRESSIONS} строк</span>}
    </footer>
  </aside>;
}

export function GraphEditor() {
  const runtime = useBoardRuntime();
  const { editingId, navigationId, close, setNavigation } = useGraphEditor();
  const layer = useLayer(editingId ?? "");
  if (!editingId || layer?.type !== LayerType.Graph || !runtime.board.canEdit) return null;
  const navigating = navigationId === editingId;
  return <GraphPanel key={editingId} id={editingId} graph={layer.graph} board={runtime.board} navigating={navigating}
    close={close} toggleNavigation={() => setNavigation(navigating ? null : editingId)} />;
}
