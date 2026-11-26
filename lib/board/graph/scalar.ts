import { derivative } from "mathjs/number";
import type { ConstantNode, FunctionNode, MathNode, OperatorNode, ParenthesisNode, SymbolNode } from "mathjs";

export interface GraphDomainBoundary {
  readonly evaluate: (value: number) => number;
  readonly validate: (value: number) => number;
}

type Scalar = (x: number, y: number) => number;
interface MathFunction { readonly arity: readonly number[]; readonly evaluate: (...values: number[]) => number }
export interface CompiledScalar { readonly evaluate: Scalar; readonly cost: number }
export type GraphBinding = number | CompiledScalar;
export type ResolveGraphBinding = (name: string) => GraphBinding | undefined;
type Variables = ReadonlyMap<string, 0 | 1>;

export const MAX_GRAPH_AST_DEPTH = 16;
export const MAX_GRAPH_COST = 192;
const MAX_GRAPH_AST_NODES = 96;
const MAX_DOMAIN_BOUNDARIES = 16;
const MAX_DERIVATIVE_INPUT_NODES = 32;
const MAX_DERIVATIVE_ATTEMPTS = 8;

const FUNCTIONS: Readonly<Record<string, MathFunction>> = {
  sin: { arity: [1], evaluate: Math.sin }, cos: { arity: [1], evaluate: Math.cos },
  tan: { arity: [1], evaluate: Math.tan }, cot: { arity: [1], evaluate: (x) => 1 / Math.tan(x) },
  asin: { arity: [1], evaluate: Math.asin }, acos: { arity: [1], evaluate: Math.acos },
  atan: { arity: [1], evaluate: Math.atan }, sinh: { arity: [1], evaluate: Math.sinh },
  cosh: { arity: [1], evaluate: Math.cosh }, tanh: { arity: [1], evaluate: Math.tanh },
  sqrt: { arity: [1], evaluate: Math.sqrt }, cbrt: { arity: [1], evaluate: Math.cbrt },
  nthRoot: { arity: [2], evaluate: (value, degree) => {
    if (!Number.isFinite(degree) || degree === 0) return NaN;
    if (value >= 0) return Math.pow(value, 1 / degree);
    return Number.isSafeInteger(degree) && Math.abs(degree % 2) === 1 ? -Math.pow(-value, 1 / degree) : NaN;
  } },
  abs: { arity: [1], evaluate: Math.abs }, exp: { arity: [1], evaluate: Math.exp },
  ln: { arity: [1], evaluate: Math.log },
  log: { arity: [1, 2], evaluate: (x, base) => base === undefined ? Math.log(x) : Math.log(x) / Math.log(base) },
  log10: { arity: [1], evaluate: Math.log10 }, log2: { arity: [1], evaluate: Math.log2 },
  min: { arity: [2, 3, 4], evaluate: Math.min }, max: { arity: [2, 3, 4], evaluate: Math.max },
};

export function isGraphBindingName(name: string): boolean {
  return /^[a-z](?:_[a-z0-9]{1,12})?$/.test(name) && name !== "x" && name !== "y" && name !== "e";
}

export class MissingGraphParameter extends Error {
  constructor(readonly parameter: string) {
    super(`Задайте значение ${parameter}.`);
  }
}

export function finiteGraphValue(value: number): number {
  return Number.isFinite(value) ? value : NaN;
}

function isCoordinateProduct(name: string): boolean {
  return /^(?:[a-z][xy]|[xy][a-z])$/.test(name);
}

export function compileGraphScalar(root: MathNode, variables: Variables, resolve: ResolveGraphBinding): CompiledScalar {
  let nodes = 0;
  let cost = 0;
  function checkCost(): void {
    if (cost > MAX_GRAPH_COST) throw new Error("Формула слишком сложная. Разделите её на более простые выражения.");
  }
  function symbol(name: string): Scalar {
    const variable = variables.get(name);
    if (variable === 0) return (x) => x;
    if (variable === 1) return (_, y) => y;
    if (name === "pi") return () => Math.PI;
    if (name === "e") return () => Math.E;
    const binding = isGraphBindingName(name) ? resolve(name) : undefined;
    if (typeof binding === "number") return () => binding;
    if (binding) throw new Error(`Укажите аргумент функции ${name}, например ${name}(x).`);
    if (isCoordinateProduct(name)) {
      const left = symbol(name[0]);
      const right = symbol(name[1]);
      return (x, y) => left(x, y) * right(x, y);
    }
    if (isGraphBindingName(name)) throw new MissingGraphParameter(name);
    throw new Error(`Неизвестная переменная «${name}».`);
  }
  function visit(node: MathNode, depth: number): Scalar {
    nodes += 1;
    cost += 1;
    if (nodes > MAX_GRAPH_AST_NODES || depth > MAX_GRAPH_AST_DEPTH) throw new Error("Формула слишком сложная. Разделите её на более простые выражения.");
    checkCost();
    if (node.type === "ConstantNode") {
      const value = (node as ConstantNode).value;
      if (typeof value !== "number" || !Number.isFinite(value)) throw new Error("В формуле допустимы только конечные числа.");
      return () => value;
    }
    if (node.type === "SymbolNode") return symbol((node as SymbolNode).name);
    if (node.type === "ParenthesisNode") return visit((node as ParenthesisNode).content, depth + 1);
    if (node.type === "FunctionNode") {
      const call = node as FunctionNode;
      const name = call.fn.type === "SymbolNode" ? call.fn.name : "";
      const builtin = Object.hasOwn(FUNCTIONS, name) ? FUNCTIONS[name] : undefined;
      if (builtin?.arity.includes(call.args.length)) {
        const args = call.args.map((argument) => visit(argument, depth + 1));
        return args.length === 1 ? (x, y) => builtin.evaluate(args[0](x, y))
          : (x, y) => builtin.evaluate(...args.map((argument) => argument(x, y)));
      }
      if (!builtin && call.args.length === 1 && (isGraphBindingName(name) || variables.has(name) || name === "e" || name === "pi")) {
        const binding = variables.has(name) ? undefined : resolve(name);
        const argument = visit(call.args[0], depth + 1);
        if (typeof binding === "object") {
          cost += binding.cost;
          checkCost();
          return (x, y) => binding.evaluate(argument(x, y), 0);
        }
        const factor = symbol(name);
        return (x, y) => factor(x, y) * argument(x, y);
      }
      throw new Error("Неизвестная функция или неверное число аргументов.");
    }
    if (node.type === "OperatorNode") {
      const operation = node as OperatorNode;
      const op: string = operation.op;
      if (!["+", "-", "*", "/", "^"].includes(op) || operation.args.length > 2) throw new Error("Доступны операции +, −, ×, / и степень ^.");
      const args = operation.args.map((argument) => visit(argument, depth + 1));
      if (args.length === 1 && (op === "+" || op === "-")) return (x, y) => (op === "-" ? -1 : 1) * args[0](x, y);
      if (args.length !== 2) throw new Error("Неверная математическая операция.");
      const [left, right] = args;
      switch (op) {
        case "+": return (x, y) => left(x, y) + right(x, y);
        case "-": return (x, y) => left(x, y) - right(x, y);
        case "*": return (x, y) => left(x, y) * right(x, y);
        case "/": return (x, y) => left(x, y) / right(x, y);
        case "^": return (x, y) => Math.pow(left(x, y), right(x, y));
      }
    }
    throw new Error("Это выражение не поддерживается. Используйте обычную числовую формулу.");
  }
  const evaluate = visit(root, 0);
  return { evaluate, cost };
}

function zeroFactors(node: MathNode): MathNode[] {
  if (node.type === "ParenthesisNode") return zeroFactors((node as ParenthesisNode).content);
  if (node.type === "OperatorNode") {
    const operation = node as OperatorNode;
    if ((operation.op as string) === "*") return operation.args.flatMap(zeroFactors);
    if (["^", "/"].includes(operation.op)) return zeroFactors(operation.args[0]);
  }
  if (node.type === "FunctionNode") {
    const call = node as FunctionNode;
    if (["abs", "sqrt", "cbrt", "nthRoot"].includes(call.fn.name)) return zeroFactors(call.args[0]);
  }
  return [node];
}

export function referencesGraphVariable(node: MathNode, variable: string): boolean {
  return node.filter((child) => {
    if (child.type !== "SymbolNode") return false;
    const { name } = child as SymbolNode;
    return name === variable || (isCoordinateProduct(name) && name.includes(variable));
  }).length > 0;
}

// Optional zero targets let the sampler break curves even at same-sign poles.
// Only the already checked AST goes into mathjs's bounded symbolic derivative.
export function graphDomainBoundaries(root: MathNode, variable: string, resolve: ResolveGraphBinding): readonly GraphDomainBoundary[] {
  const boundaries: GraphDomainBoundary[] = [];
  const seen = new Set<string>();
  let derivativeAttempts = 0;
  const variables: Variables = new Map([[variable, 0]]);
  const hasVariable = (node: MathNode): boolean => referencesGraphVariable(node, variable);
  const compile = (node: MathNode) => {
    const { evaluate } = compileGraphScalar(node, variables, resolve);
    return (value: number) => evaluate(value, 0);
  };
  function addZeroTarget(target: MathNode): void {
    if (!hasVariable(target) || boundaries.length >= MAX_DOMAIN_BOUNDARIES) return;
    const validate = compile(target);
    for (const factor of zeroFactors(target)) {
      for (const differentiated of [false, true]) {
        if (boundaries.length >= MAX_DOMAIN_BOUNDARIES) return;
        try {
          if (differentiated && (derivativeAttempts >= MAX_DERIVATIVE_ATTEMPTS ||
            factor.filter(() => true).length > MAX_DERIVATIVE_INPUT_NODES)) continue;
          if (differentiated) derivativeAttempts += 1;
          const candidate = differentiated ? derivative(factor, variable, { simplify: false }) : factor;
          if (!hasVariable(candidate)) continue;
          const key = `${candidate.toString()}|${target.toString()}`;
          if (seen.has(key)) continue;
          const evaluate = compile(candidate);
          seen.add(key);
          boundaries.push({ evaluate, validate });
        } catch {
          // An optional target may exceed the expression budget.
        }
      }
    }
  }
  root.traverse((node) => {
    if (boundaries.length >= MAX_DOMAIN_BOUNDARIES) return;
    if (node.type === "OperatorNode") {
      const operation = node as OperatorNode;
      if ((operation.op as string) === "/") addZeroTarget(operation.args[1]);
      if ((operation.op as string) === "^" && !hasVariable(operation.args[1]) &&
        compile(operation.args[1])(0) < 0) addZeroTarget(operation.args[0]);
    }
    if (node.type === "FunctionNode") {
      const call = node as FunctionNode;
      if (["ln", "log", "log2", "log10"].includes(call.fn.name)) addZeroTarget(call.args[0]);
      if ((call.fn.name === "tan" || call.fn.name === "cot") && hasVariable(call.args[0])) {
        const argument = compile(call.args[0]);
        const trigonometric = call.fn.name === "tan" ? Math.cos : Math.sin;
        const evaluate = (value: number): number => trigonometric(argument(value));
        boundaries.push({ evaluate, validate: evaluate });
      }
    }
  });
  return boundaries;
}
