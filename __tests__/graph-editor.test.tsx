import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GraphEditor } from "@/components/board-graph/editor";
import { GraphEditorProvider, useGraphEditor } from "@/components/board-graph/provider";
import { createLayer } from "@/lib/board/model";
import { BoardDocument } from "@/lib/collaboration/document";
import { BoardRuntimeContext } from "@/lib/collaboration/react";
import type { BoardRuntime } from "@/lib/collaboration/runtime";
import { LayerType } from "@/types/board-canvas";
import type { GraphLayer } from "@/types/board-canvas";

let board: BoardDocument;
let graphId: string;

function Launcher() {
  const editor = useGraphEditor();
  return <>
    <button type="button" onClick={() => editor.open(graphId)}>Открыть график</button>
    <output data-testid="editor-state">{JSON.stringify({ editingId: editor.editingId, navigationId: editor.navigationId })}</output>
  </>;
}

function setup() {
  const runtime = { board } as unknown as BoardRuntime;
  render(<BoardRuntimeContext.Provider value={runtime}>
    <GraphEditorProvider><Launcher /><GraphEditor /></GraphEditorProvider>
  </BoardRuntimeContext.Provider>);
  fireEvent.click(screen.getByRole("button", { name: "Открыть график" }));
}

const graph = (): GraphLayer => board.getLayer(graphId) as GraphLayer;

beforeEach(() => {
  board = new BoardDocument();
  [graphId] = board.insert([createLayer(LayerType.Graph, { x: 100, y: 100 }, { r: 0, g: 0, b: 0 })]);
});
afterEach(() => { cleanup(); board.destroy(); });

describe("graph editor", () => {
  it("keeps repeated zoom steps compact and reversible without changing untouched precision", () => {
    setup();
    const axes = screen.getByRole("button", { name: "Область и сетка" });
    expect(axes.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(axes);
    expect(screen.queryByText("Угол блока сохраняет пропорции. Боковая ручка меняет ширину или высоту.")).toBeNull();
    const zoomIn = screen.getByRole("button", { name: "Приблизить график" });
    const zoomOut = screen.getByRole("button", { name: "Отдалить график" });
    fireEvent.click(zoomIn); fireEvent.click(zoomIn);
    expect((screen.getByLabelText("Минимум X") as HTMLInputElement).value).toBe("-5.12");
    expect((screen.getByLabelText("Максимум Y") as HTMLInputElement).value).toBe("3.52");
    expect(graph().graph.viewport).toEqual({ xMin: -5.12, xMax: 5.12, yMin: -3.52, yMax: 3.52 });
    fireEvent.click(zoomOut); fireEvent.click(zoomOut);
    expect(graph().graph.viewport).toEqual({ xMin: -8, xMax: 8, yMin: -5.5, yMax: 5.5 });

    const precise = { xMin: -5.120000000000001, xMax: Math.PI, yMin: -3.5200000000000005, yMax: 9.123456789012345 };
    act(() => board.updateGraphSettings(graphId, { viewport: precise }));
    expect((screen.getByLabelText("Минимум X") as HTMLInputElement).value).toBe("-5.12");
    fireEvent.click(screen.getByRole("button", { name: "Применить границы" }));
    expect(graph().graph.viewport).toEqual(precise);
    fireEvent.change(screen.getByLabelText("Минимум Y"), { target: { value: "-4.123456789012345" } });
    fireEvent.click(screen.getByRole("button", { name: "Применить границы" }));
    expect(graph().graph.viewport).toEqual({ ...precise, yMin: -4.123456789012345 });
  });

  it("keeps incomplete formulas editable without changing another row and edits visibility and color independently", () => {
    setup();
    const second = { ...graph().graph.expressions.line };
    fireEvent.change(screen.getByLabelText("Формула 1"), { target: { value: "y = sqrt(" } });
    expect(graph().graph.expressions.parabola.formula).toBe("y = sqrt(");
    expect(screen.getByLabelText("Формула 1").getAttribute("aria-invalid")).toBe("true");
    expect(graph().graph.expressions.line).toEqual(second);
    expect(screen.getByLabelText("Формула 2").getAttribute("aria-invalid")).toBe("false");

    fireEvent.change(screen.getByLabelText("Формула 1"), { target: { value: "y <= 2x + 1" } });
    expect(screen.getByLabelText("Формула 1").getAttribute("aria-invalid")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "Скрыть график 1" }));
    fireEvent.change(screen.getByLabelText("Цвет графика 1"), { target: { value: "#059669" } });
    expect(graph().graph.expressions.parabola).toMatchObject({ formula: "y <= 2x + 1", color: "#059669", visible: false });
    expect(graph().graph.expressions.line).toEqual(second);
    fireEvent.click(screen.getByRole("button", { name: "Показать график 1" }));
    expect(graph().graph.expressions.parabola.visible).toBe(true);
  });

  it("adds the next row with Enter, focuses it and enforces the expression limit", () => {
    setup();
    fireEvent.keyDown(screen.getByLabelText("Формула 2"), { key: "Enter" });
    expect(Object.keys(graph().graph.expressions)).toHaveLength(3);
    expect(document.activeElement).toBe(screen.getByLabelText("Формула 3"));
    fireEvent.keyDown(screen.getByLabelText("Формула 3"), { key: "Enter" });
    expect(Object.keys(graph().graph.expressions)).toHaveLength(3);
    for (let index = 3; index < 12; index += 1) fireEvent.click(screen.getByRole("button", { name: "Добавить формулу" }));
    expect(Object.keys(graph().graph.expressions)).toHaveLength(12);
    expect((screen.getByRole("button", { name: "Добавить формулу" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Удалить формулу 12" }));
    expect(Object.keys(graph().graph.expressions)).toHaveLength(11);
    expect((screen.getByRole("button", { name: "Добавить формулу" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("validates range drafts before saving and preserves them while formulas change", () => {
    setup();
    const axes = screen.getByRole("button", { name: "Область и сетка" });
    fireEvent.click(axes);
    const initial = { ...graph().graph.viewport };
    fireEvent.change(screen.getByLabelText("Минимум X"), { target: { value: "20" } });
    fireEvent.click(screen.getByRole("button", { name: "Применить границы" }));
    expect(screen.getByRole("alert").textContent).toContain("возрастающие границы");
    expect(graph().graph.viewport).toEqual(initial);

    fireEvent.change(screen.getByLabelText("Минимум X"), { target: { value: "-12" } });
    fireEvent.click(axes);
    fireEvent.change(screen.getByLabelText("Формула 1"), { target: { value: "y = sin(x)" } });
    fireEvent.click(axes);
    expect((screen.getByLabelText("Минимум X") as HTMLInputElement).value).toBe("-12");
    expect(graph().graph.viewport).toEqual(initial);
    fireEvent.keyDown(screen.getByLabelText("Максимум X"), { key: "Enter" });
    fireEvent.submit(screen.getByLabelText("Максимум X").closest("form")!);
    expect(graph().graph.viewport).toEqual({ ...initial, xMin: -12 });

    fireEvent.click(screen.getByRole("button", { name: "Приблизить график" }));
    expect(graph().graph.viewport.xMax - graph().graph.viewport.xMin).toBeCloseTo(16);
    fireEvent.click(screen.getByLabelText("Показывать сетку"));
    expect(graph().graph.showGrid).toBe(false);
  });

  it("wraps only the selected part of a formula and keeps the caret inside the inserted template", () => {
    setup();
    const input = screen.getByLabelText<HTMLInputElement>("Формула 1");
    fireEvent.change(input, { target: { value: "y = x + 2" } });
    act(() => input.focus());
    input.setSelectionRange(4, 5);
    fireEvent.click(screen.getByRole("button", { name: "Знаки и примеры" }));
    fireEvent.click(screen.getByRole("button", { name: "Модуль" }));
    expect(graph().graph.expressions.parabola.formula).toBe("y = |x| + 2");
    expect(document.activeElement).toBe(input);
    expect(input.selectionStart).toBe(5);
    expect(input.selectionEnd).toBe(6);
    expect(input.getAttribute("aria-invalid")).toBe("false");
  });

  it("suggests a missing parameter and stores changes to its slider in the formula", () => {
    setup();
    const input = screen.getByLabelText("Формула 1");
    fireEvent.change(input, { target: { value: "y = a|x|" } });
    expect(input.getAttribute("aria-invalid")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Добавить a" }));
    expect(input.getAttribute("aria-invalid")).toBe("false");
    fireEvent.change(screen.getByRole("slider", { name: "Параметр a" }), { target: { value: "2.5" } });
    expect(screen.getByLabelText<HTMLInputElement>("Формула 3").value).toBe("a = 2.5");
  });

  it("keeps board shortcuts out of the panel and exits graph navigation before closing on Escape", () => {
    setup();
    const boardShortcut = vi.fn();
    document.addEventListener("keydown", boardShortcut);
    try {
      fireEvent.keyDown(screen.getByLabelText("Формула 1"), { key: "Delete" });
      expect(boardShortcut).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Двигать оси" }));
      expect(screen.getByRole("button", { name: "Двигать оси" }).getAttribute("aria-pressed")).toBe("true");
      fireEvent.keyDown(screen.getByRole("complementary", { name: "Редактор графика" }), { key: "Escape" });
      expect(screen.getByRole("button", { name: "Двигать оси" }).getAttribute("aria-pressed")).toBe("false");
      expect(screen.getByRole("complementary", { name: "Редактор графика" })).toBeTruthy();
      fireEvent.keyDown(screen.getByLabelText("Формула 1"), { key: "Escape" });
      expect(screen.queryByRole("complementary", { name: "Редактор графика" })).toBeNull();
      expect(screen.getByTestId("editor-state").textContent).toBe(JSON.stringify({ editingId: null, navigationId: null }));
    } finally { document.removeEventListener("keydown", boardShortcut); }
    act(() => board.setWritable(false));
    fireEvent.click(screen.getByRole("button", { name: "Открыть график" }));
    expect(screen.queryByRole("complementary", { name: "Редактор графика" })).toBeNull();
  });
});
