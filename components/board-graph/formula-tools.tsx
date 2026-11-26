import { Button } from "@/components/ui/button";

export interface FormulaTool {
  readonly name: string;
  readonly label: string;
  readonly prefix: string;
  readonly suffix: string;
  readonly placeholder: string;
}

const TOOLS: readonly FormulaTool[] = [
  { name: "Модуль", label: "|x|", prefix: "|", suffix: "|", placeholder: "x" },
  { name: "Квадратный корень", label: "√x", prefix: "√(", suffix: ")", placeholder: "x" },
  { name: "Корень n-й степени", label: "ⁿ√x", prefix: "\\sqrt[3]{", suffix: "}", placeholder: "x" },
  { name: "Дробь", label: "x⁄₂", prefix: "\\frac{", suffix: "}{2}", placeholder: "x" },
  { name: "Степень", label: "x²", prefix: "(", suffix: ")^2", placeholder: "x" },
  { name: "Число пи", label: "π", prefix: "π", suffix: "", placeholder: "" },
];

const EXAMPLES = [
  { label: "y = |x|", formula: "y = |x|" },
  { label: "y = √x", formula: "y = √x" },
  { label: "(2, 3)", formula: "(2, 3)" },
  { label: "x² + y² = 9", formula: "x^2 + y^2 = 9" },
  { label: "y = x {0 < x < 2}", formula: "y = x {0 < x < 2}" },
  { label: "a = 2", formula: "a = 2" },
];

export function GraphFormulaTools({ canInsert, canAdd, onInsert, onAdd }: {
  canInsert: boolean; canAdd: boolean; onInsert: (tool: FormulaTool) => void; onAdd: (formula: string) => void;
}) {
  return <div className="space-y-2.5 border-t border-slate-100 px-3 py-3">
    <div className="grid grid-cols-6 gap-1.5" role="group" aria-label="Знаки и шаблоны">
      {TOOLS.map((tool) => <Button key={tool.name} type="button" variant="outline" size="sm" disabled={!canInsert}
        className="h-9 px-0 font-serif text-base text-slate-700 shadow-none" aria-label={tool.name} title={tool.name}
        onMouseDown={(event) => event.preventDefault()} onClick={() => onInsert(tool)}>{tool.label}</Button>)}
    </div>
    <details className="text-xs text-slate-600">
      <summary className="cursor-pointer rounded px-1 py-1.5 font-medium hover:bg-slate-50">Примеры формул</summary>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {EXAMPLES.map(({ label, formula }) => <Button key={formula} type="button" size="sm" variant="secondary"
          className="h-7 px-2 font-mono text-xs" disabled={!canAdd} aria-label={`Добавить пример ${formula}`}
          onClick={() => onAdd(formula)}>{label}</Button>)}
      </div>
      <p className="mt-2 px-1 leading-relaxed">Вставьте LaTeX из буфера или введите формулу с клавиатуры.</p>
    </details>
  </div>;
}
