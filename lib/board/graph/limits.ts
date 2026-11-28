import type { GraphViewport } from "../../../types/board-canvas";
import { axisOf, reverseGraphOperator } from "./formula";
import type { GraphAxis, GraphRestriction } from "./formula";
import { compileGraphScalar } from "./scalar";
import type { ResolveGraphBinding } from "./scalar";

interface Edge { readonly value: number; readonly inclusive: boolean }
interface AxisLimits { min?: Edge; max?: Edge }
export type GraphLimits = Readonly<Partial<Record<GraphAxis, Readonly<AxisLimits>>>>;

export function compileGraphLimits(restrictions: readonly GraphRestriction[], resolve: ResolveGraphBinding): GraphLimits {
  const axes: Partial<Record<GraphAxis, AxisLimits>> = {};
  for (const { left, right, operator } of restrictions.flat()) {
    const leftAxis = axisOf(left);
    const rightAxis = axisOf(right);
    const axis = leftAxis ?? rightAxis;
    if (!axis || (leftAxis && rightAxis)) throw new Error("В ограничении сравните x или y с числом или параметром.");
    const value = compileGraphScalar(leftAxis ? right : left, new Map(), resolve).evaluate(0, 0);
    if (!Number.isFinite(value)) throw new Error("Граница области должна быть конечным числом.");
    const op = leftAxis ? operator : reverseGraphOperator(operator);
    const side = op.startsWith("<") ? "max" : "min";
    const inclusive = op.endsWith("=");
    const limits = axes[axis] ?? (axes[axis] = {});
    const previous = limits[side];
    const tighter = !previous || (side === "max" ? value < previous.value : value > previous.value);
    if (tighter || (value === previous?.value && !inclusive)) limits[side] = { value, inclusive };
  }
  return axes;
}

function contains(limits: Readonly<AxisLimits> | undefined, value: number): boolean {
  const { min, max } = limits ?? {};
  return Number.isFinite(value) && (!min || (min.inclusive ? value >= min.value : value > min.value)) &&
    (!max || (max.inclusive ? value <= max.value : value < max.value));
}

export function graphLimitsContain(limits: GraphLimits, x: number, y: number): boolean {
  return contains(limits.x, x) && contains(limits.y, y);
}

export function clipGraphViewport(viewport: GraphViewport, limits: GraphLimits): GraphViewport | null {
  const xMin = Math.max(viewport.xMin, limits.x?.min?.value ?? -Infinity);
  const yMin = Math.max(viewport.yMin, limits.y?.min?.value ?? -Infinity);
  const xMax = Math.min(viewport.xMax, limits.x?.max?.value ?? Infinity);
  const yMax = Math.min(viewport.yMax, limits.y?.max?.value ?? Infinity);
  return xMin < xMax && yMin < yMax ? { xMin, xMax, yMin, yMax } : null;
}
