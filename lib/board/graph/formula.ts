import { parse } from "mathjs/number";
import type { MathNode, SymbolNode } from "mathjs";

import { normalizeGraphFormula } from "./formula-syntax";
import { MAX_GRAPH_FORMULA_LENGTH } from "./model";
import { isGraphBindingName } from "./scalar";

export type GraphOperator = "=" | "<" | ">" | "<=" | ">=";
export type GraphAxis = "x" | "y";

const MAX_PARSE_CACHE = 192;
const MAX_RESTRICTIONS = 6;
const OPERATORS: Readonly<Record<GraphOperator, string>> = { "=": "=", "<": "<", ">": ">", "<=": "\\le", ">=": "\\ge" };
const REVERSED: Readonly<Record<GraphOperator, GraphOperator>> = { "=": "=", "<": ">", ">": "<", "<=": ">=", ">=": "<=" };

export interface GraphRelation { readonly left: MathNode; readonly operator: GraphOperator; readonly right: MathNode }
export type GraphRestriction = readonly [GraphRelation, ...GraphRelation[]];
type Formula =
  { readonly kind: "formula"; readonly body: MathNode } |
  ({ readonly kind: "relation" } & GraphRelation) |
  { readonly kind: "point"; readonly x: MathNode; readonly y: MathNode } |
  { readonly kind: "definition"; readonly name: string; readonly argument?: string; readonly body: MathNode; readonly literal: boolean };
export type ParsedGraphFormula = Formula & { readonly restrictions: readonly GraphRestriction[] };
type ParseResult = { readonly ok: true; readonly formula: ParsedGraphFormula } | { readonly ok: false; readonly error: string };

export function axisOf(node: MathNode): GraphAxis | undefined {
  const name = node.type === "SymbolNode" ? (node as SymbolNode).name : undefined;
  return name === "x" || name === "y" ? name : undefined;
}

export function reverseGraphOperator(operator: GraphOperator): GraphOperator {
  return REVERSED[operator];
}

function readMath(input: string): MathNode {
  if (!input.trim()) throw new Error("Допишите выражение.");
  try {
    return parse(input);
  } catch {
    throw new Error("Проверьте скобки, знаки операций и аргументы функций.");
  }
}

function formulaParts(source: string): Formula {
  const comparison = source.split(/(<=|>=|<|>|=)/);
  if (comparison.length > 1) {
    if (comparison.length !== 3) throw new Error("Используйте один знак сравнения в формуле.");
    const [left, op, right] = comparison;
    const definition = /^([a-z](?:_[a-z0-9]{1,12})?)(?:\s*\(\s*([a-z])\s*\))?$/.exec(left.trim());
    if (op === "=" && definition && isGraphBindingName(definition[1])) {
      const [, name, argument] = definition;
      if (argument === "e") throw new Error("Используйте для аргумента букву, отличную от e.");
      return { kind: "definition", name, argument, body: readMath(right),
        literal: /^\s*[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?\s*$/.test(right) };
    }
    return { kind: "relation", left: readMath(left), operator: op as GraphOperator, right: readMath(right) };
  }
  if (source.startsWith("(") && source.endsWith(")")) {
    let depth = 0;
    for (let index = 1; index < source.length - 1; index += 1) {
      if (source[index] === "(") depth += 1;
      if (source[index] === ")") depth -= 1;
      if (depth < 0) break;
      if (source[index] === "," && depth === 0) {
        return { kind: "point", x: readMath(source.slice(1, index)), y: readMath(source.slice(index + 1, -1)) };
      }
    }
  }
  return { kind: "formula", body: readMath(source) };
}

function parseRestrictions(source: string): readonly GraphRestriction[] {
  const restrictions: GraphRestriction[] = [];
  let count = 0;
  let remaining = source.trim();
  while (remaining) {
    const braces = /^\{([^{}]*)\}\s*/.exec(remaining);
    if (!braces) throw new Error("Запишите ограничение в конце формулы, например {−2 < x < 2}.");
    remaining = remaining.slice(braces[0].length);
    const comparison = braces[1].split(/(<=|>=|<|>)/);
    if (comparison.length !== 3 && comparison.length !== 5) throw new Error("Укажите границу для x или y, например {x ≥ 0}.");
    const sides = comparison.filter((_, index) => index % 2 === 0).map(readMath);
    const group: [GraphRelation, ...GraphRelation[]] = [
      { left: sides[0], operator: comparison[1] as GraphOperator, right: sides[1] },
    ];
    if (sides.length === 3) group.push({ left: sides[1], operator: comparison[3] as GraphOperator, right: sides[2] });
    restrictions.push(group);
    count += group.length;
    if (count > MAX_RESTRICTIONS) throw new Error(`Укажите до ${MAX_RESTRICTIONS} границ в одной формуле.`);
  }
  return restrictions;
}

const cache = new Map<string, ParseResult>();

export function parseGraphFormula(source: string): ParseResult {
  if (source.length > MAX_GRAPH_FORMULA_LENGTH) return { ok: false, error: `Формула длиннее ${MAX_GRAPH_FORMULA_LENGTH} символов.` };
  const cached = cache.get(source);
  if (cached) return cached;
  let result: ParseResult;
  try {
    const normalized = normalizeGraphFormula(source);
    const start = normalized.indexOf("{");
    const main = (start < 0 ? normalized : normalized.slice(0, start)).trim();
    if (!main) throw new Error("Введите формулу.");
    const restrictions = start < 0 ? [] : parseRestrictions(normalized.slice(start));
    result = { ok: true, formula: { ...formulaParts(main), restrictions } };
  } catch (error) {
    result = { ok: false, error: error instanceof Error ? error.message : "Проверьте формулу." };
  }
  if (cache.size >= MAX_PARSE_CACHE) cache.delete(cache.keys().next().value!);
  cache.set(source, result);
  return result;
}

function nodeTex(node: MathNode): string {
  return node.toTex({ parenthesis: "auto" });
}

export function graphFormulaTex(formula: ParsedGraphFormula): string {
  const comparison = ({ operator, right }: GraphRelation): string => `${OPERATORS[operator]} ${nodeTex(right)}`;
  let math: string;
  switch (formula.kind) {
    case "formula": math = nodeTex(formula.body); break;
    case "relation": math = `${nodeTex(formula.left)} ${comparison(formula)}`; break;
    case "point": math = `\\left(${nodeTex(formula.x)}, ${nodeTex(formula.y)}\\right)`; break;
    case "definition": {
      const [base, subscript] = formula.name.split("_");
      const name = subscript ? `${base}_{${subscript}}` : base;
      math = `${name}${formula.argument ? `(${formula.argument})` : ""} = ${nodeTex(formula.body)}`;
      break;
    }
  }
  return math + formula.restrictions.map((group) => `\\;\\left\\{${nodeTex(group[0].left)} ${group.map(comparison).join(" ")}\\right\\}`).join("");
}
