import type { ConstantNode, FunctionNode, MathNode, OperatorNode, ParenthesisNode } from "mathjs";
import type { GraphExpression } from "../../../types/board-canvas";

import { axisOf, graphFormulaTex, parseGraphFormula, reverseGraphOperator } from "./formula";
import type { GraphAxis, GraphOperator, GraphRelation, ParsedGraphFormula } from "./formula";
import { compileGraphLimits, graphLimitsContain } from "./limits";
import type { GraphLimits } from "./limits";
import {
  compileGraphScalar, finiteGraphValue, graphDomainBoundaries, MAX_GRAPH_COST, MissingGraphParameter, referencesGraphVariable,
} from "./scalar";
import type { GraphBinding, GraphDomainBoundary, ResolveGraphBinding } from "./scalar";

export type { GraphDomainBoundary } from "./scalar";
export type { GraphOperator } from "./formula";
export { MAX_GRAPH_AST_DEPTH } from "./scalar";

interface GraphCurve {
  readonly kind: "curve";
  readonly axis: GraphAxis;
  readonly operator: GraphOperator;
  readonly evaluate: (value: number) => number;
  readonly domainBoundaries: readonly GraphDomainBoundary[];
}

interface GraphImplicit {
  readonly kind: "implicit";
  readonly operator: GraphOperator;
  readonly evaluate: (x: number, y: number) => number;
}

interface GraphPoint { readonly kind: "point"; readonly x: number; readonly y: number }
interface GraphParameter { readonly kind: "parameter"; readonly name: string; readonly value: number; readonly literal: boolean }

export type GraphPrimitive = GraphCurve | GraphImplicit | GraphPoint;
export type GraphExpressionCompilation =
  { readonly ok: true; readonly format: () => string; readonly limits: GraphLimits } & (GraphPrimitive | GraphParameter) |
  { readonly ok: false; readonly error: string; readonly missingParameter?: string };

type Definition = Extract<ParsedGraphFormula, { kind: "definition" }>;
interface DefinitionRow { readonly id: string; readonly formula: Definition }
const MAX_DEFINITION_DEPTH = 12;
const CONSTANTS = new Map<string, 0 | 1>();
const COORDINATES = new Map<string, 0 | 1>([["x", 0], ["y", 1]]);

function scalarCurve(body: MathNode, axis: GraphAxis, operator: GraphOperator, variable: string,
  resolve: ResolveGraphBinding): GraphCurve {
  const { evaluate } = compileGraphScalar(body, new Map([[variable, 0]]), resolve);
  let boundaries: readonly GraphDomainBoundary[] | undefined;
  return { kind: "curve", axis, operator, evaluate: (value) => Number.isFinite(value) ? finiteGraphValue(evaluate(value, 0)) : NaN,
    get domainBoundaries() { return boundaries ??= graphDomainBoundaries(body, variable, resolve); } };
}

function ungroup(node: MathNode): MathNode {
  return node.type === "ParenthesisNode" ? ungroup((node as ParenthesisNode).content) : node;
}

function isZero(node: MathNode): boolean {
  return node.type === "ConstantNode" && (node as ConstantNode).value === 0;
}

// The zero set survives these operations, even when their output has the
// same sign on both sides and a sign-change sampler would miss the curve.
function zeroResidual(node: MathNode): MathNode {
  const body = ungroup(node);
  if (body.type === "OperatorNode") {
    const { op, args } = body as OperatorNode;
    const exponent = op === "^" ? ungroup(args[1]) : null;
    if (exponent?.type === "ConstantNode" && (exponent as ConstantNode).value > 0) return zeroResidual(args[0]);
  }
  if (body.type === "FunctionNode") {
    const { fn, args } = body as FunctionNode;
    if (["abs", "sqrt", "cbrt"].includes(fn.name)) return zeroResidual(args[0]);
  }
  return node;
}

function compileRelation(relation: GraphRelation, resolve: ResolveGraphBinding): GraphCurve | GraphImplicit {
  const { left, operator, right } = relation;
  if (operator !== "=" && left.type === "FunctionNode") {
    const { fn, args } = left as FunctionNode;
    // Older boards could use f(x) as the ordinate in an inequality.
    if (fn.name === "f" && args.length === 1 && axisOf(args[0]) === "x" && resolve("f") === undefined) {
      return scalarCurve(right, "y", operator, "x", resolve);
    }
  }
  const lhsAxis = axisOf(left);
  const rhsAxis = axisOf(right);
  if (lhsAxis && !referencesGraphVariable(right, lhsAxis)) {
    return scalarCurve(right, lhsAxis, operator, lhsAxis === "x" ? "y" : "x", resolve);
  }
  if (rhsAxis && !referencesGraphVariable(left, rhsAxis)) {
    return scalarCurve(left, rhsAxis, reverseGraphOperator(operator), rhsAxis === "x" ? "y" : "x", resolve);
  }
  const lhs = compileGraphScalar(left, COORDINATES, resolve);
  const rhs = compileGraphScalar(right, COORDINATES, resolve);
  if (lhs.cost + rhs.cost > MAX_GRAPH_COST) throw new Error("Упростите уравнение или неравенство.");
  if (operator === "=") {
    const nonzeroSide = isZero(ungroup(right)) ? left : isZero(ungroup(left)) ? right : null;
    const residual = nonzeroSide && zeroResidual(nonzeroSide);
    if (residual && residual !== nonzeroSide) {
      const { evaluate } = compileGraphScalar(residual, COORDINATES, resolve);
      return { kind: "implicit", operator, evaluate: (x, y) => finiteGraphValue(evaluate(x, y)) };
    }
  }
  return { kind: "implicit", operator, evaluate: (x, y) => finiteGraphValue(lhs.evaluate(x, y) - rhs.evaluate(x, y)) };
}

function definitionResolver(definitions: ReadonlyMap<string, DefinitionRow>): ResolveGraphBinding {
  const bindings = new Map<string, GraphBinding | Error>();
  const active = new Set<string>();
  function resolve(name: string): GraphBinding | undefined {
    const previous = bindings.get(name);
    if (previous instanceof Error) throw previous;
    if (previous !== undefined) return previous;
    const definition = definitions.get(name)?.formula;
    if (!definition) return undefined;
    if (active.has(name)) throw new Error(`Уберите циклическую ссылку на ${name}.`);
    if (active.size >= MAX_DEFINITION_DEPTH) throw new Error("Слишком длинная цепочка определений.");
    active.add(name);
    try {
      const { argument, body, restrictions } = definition;
      if (!argument && restrictions.length) throw new Error("Добавьте ограничение к формуле графика.");
      const limits = compileGraphLimits(restrictions, resolve);
      const compiled = compileGraphScalar(body, argument ? new Map([[argument, 0]]) : CONSTANTS, resolve);
      const binding = argument ? { cost: compiled.cost, evaluate: (value: number) => {
        const output = compiled.evaluate(value, 0);
        return graphLimitsContain(limits, value, output) ? output : NaN;
      } } : compiled.evaluate(0, 0);
      if (typeof binding === "number" && !Number.isFinite(binding)) throw new Error(`Значение ${name} должно быть конечным числом.`);
      bindings.set(name, binding);
      return binding;
    } catch (error) {
      const failure = error instanceof Error ? error : new Error("Проверьте определение.");
      bindings.set(name, failure);
      throw failure;
    } finally {
      active.delete(name);
    }
  }
  return resolve;
}

function compile(formula: ParsedGraphFormula, resolve: ResolveGraphBinding, independentDefinition = false): GraphExpressionCompilation {
  try {
    const limits = compileGraphLimits(formula.restrictions, resolve);
    let primitive: GraphPrimitive | GraphParameter;
    switch (formula.kind) {
      case "formula": primitive = scalarCurve(formula.body, "y", "=", "x", resolve); break;
      case "relation": primitive = compileRelation(formula, resolve); break;
      case "point": {
        const x = compileGraphScalar(formula.x, CONSTANTS, resolve).evaluate(0, 0);
        const y = compileGraphScalar(formula.y, CONSTANTS, resolve).evaluate(0, 0);
        if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error("Координаты точки должны быть конечными числами.");
        primitive = { kind: "point", x, y };
        break;
      }
      case "definition": {
        const { name, argument, literal } = formula;
        const binding = independentDefinition ? undefined : resolve(name);
        if (typeof binding === "number") {
          primitive = { kind: "parameter", name, value: binding, literal };
        } else if (argument && (binding || independentDefinition)) {
          primitive = scalarCurve(formula.body, "y", "=", argument, resolve);
        } else {
          throw new Error("Проверьте определение.");
        }
        break;
      }
    }
    let latex: string | undefined;
    // A curve uses a getter for optional sampling hints. Keep it lazy in the editor.
    return Object.assign(primitive, { ok: true as const, limits, format: () => latex ??= graphFormulaTex(formula) });
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Проверьте формулу.",
      missingParameter: error instanceof MissingGraphParameter ? error.parameter : undefined };
  }
}

export function compileGraphPlan(rows: readonly [string, GraphExpression][]): ReadonlyMap<string, GraphExpressionCompilation> {
  const parsed = rows.map(([id, row]) => ({ id, result: parseGraphFormula(row.formula) }));
  const definitions = new Map<string, DefinitionRow>();
  for (const { id, result } of parsed) {
    if (result.ok && result.formula.kind === "definition" && !definitions.has(result.formula.name)) {
      definitions.set(result.formula.name, { id, formula: result.formula });
    }
  }
  const resolve = definitionResolver(definitions);
  return new Map(parsed.map(({ id, result }): [string, GraphExpressionCompilation] => {
    if (!result.ok) return [id, result];
    const { formula } = result;
    if (formula.kind === "definition" && definitions.get(formula.name)?.id !== id) {
      if (formula.name === "f" && formula.argument === "x" && definitions.get(formula.name)?.formula.argument === "x") {
        // Before names were shared each f(x) definition was its own curve.
        return [id, compile(formula, resolve, true)];
      }
      return [id, { ok: false, error: `Имя ${formula.name} уже используется.` }];
    }
    return [id, compile(formula, resolve)];
  }));
}

export function compileGraphExpression(source: string): GraphExpressionCompilation {
  const result = parseGraphFormula(source);
  if (!result.ok) return result;
  const { formula } = result;
  const resolve = definitionResolver(new Map(formula.kind === "definition" ? [[formula.name, { id: "", formula }]] : []));
  return compile(formula, resolve);
}
