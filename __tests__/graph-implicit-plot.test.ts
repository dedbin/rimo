import { describe, expect, it } from "vitest";

import { sampleImplicitGraph } from "@/lib/board/graph/implicit-plot";

const viewport = { xMin: -4, xMax: 4, yMin: -4, yMax: 4 };
const circle = (x: number, y: number): number => x * x + y * y - 4;

function points(path: string): [number, number][] {
  return Array.from(path.matchAll(/[ML]([^ ]+) ([^MLZ]+)/g), (match) => [Number(match[1]), Number(match[2])]);
}

describe("implicit graph sampling", () => {
  it("stitches a smooth closed curve without filling an equation", () => {
    const { contour, fill, limited } = sampleImplicitGraph(circle, "=", viewport, 640, 440);
    expect(contour.match(/M/g)).toHaveLength(1);
    expect(contour.endsWith("Z")).toBe(true);
    expect(fill).toBe("");
    expect(limited).toBe(false);
    const vertices = points(contour);
    expect(vertices.length).toBeGreaterThan(60);
    for (const [x, y] of vertices) expect(Math.hypot(x, y)).toBeCloseTo(2, 2);
  });

  it("fills the requested side and respects the clipped viewport", () => {
    const clipped = { xMin: -1.5, xMax: 2.5, yMin: -0.5, yMax: 1.5 };
    const evaluate = (x: number): number => x - 0.37;
    const left = sampleImplicitGraph(evaluate, "<", clipped, 640, 440);
    const right = sampleImplicitGraph(evaluate, ">=", clipped, 640, 440);
    expect(left.contour.match(/M/g)).toHaveLength(1);
    expect(right.contour.match(/M/g)).toHaveLength(1);
    expect(left.fill.length).toBeGreaterThan(0);
    expect(right.fill.length).toBeGreaterThan(0);
    for (const [x, y] of points(left.fill)) {
      expect(x).toBeGreaterThanOrEqual(clipped.xMin);
      expect(x).toBeLessThanOrEqual(0.37);
      expect(y).toBeGreaterThanOrEqual(clipped.yMin);
      expect(y).toBeLessThanOrEqual(clipped.yMax);
    }
    expect(points(right.fill).every(([x]) => x >= 0.37 && x <= clipped.xMax)).toBe(true);
  });

  it("merges completely shaded cells without inventing a contour", () => {
    const clipped = { xMin: -1, xMax: 1, yMin: -1, yMax: 1 };
    const { contour, fill } = sampleImplicitGraph(circle, "<=", clipped, 640, 440);
    expect(contour).toBe("");
    expect(fill.match(/M/g)).toHaveLength(55);
    expect(sampleImplicitGraph(circle, ">", clipped, 640, 440).fill).toBe("");
  });

  it("does not draw a contour along a sign-flipping pole", () => {
    const pole = (x: number, y: number): number => 1 / (x - y / 4 - 0.037);
    expect(sampleImplicitGraph(pole, "=", viewport, 640, 440).contour).toBe("");
    const { contour, fill } = sampleImplicitGraph(pole, "<", viewport, 640, 440);
    expect(contour).toBe("");
    expect(fill.length).toBeGreaterThan(0);
  });

  it("omits cells outside the real domain", () => {
    const curve = (x: number, y: number): number => Math.sqrt(x) + y;
    const { contour, fill } = sampleImplicitGraph(curve, ">", viewport, 640, 440);
    const vertices = [...points(contour), ...points(fill)];
    expect(vertices.length).toBeGreaterThan(0);
    expect(vertices.every(([x, y]) => x >= 0 && Number.isFinite(y))).toBe(true);
  });

  it("caps work and path size for a densely oscillating relation", () => {
    let evaluations = 0;
    const oscillation = (x: number, y: number): number => {
      evaluations += 1;
      return Math.cos(x * 8 * Math.PI) * Math.cos(y * 8 * Math.PI);
    };
    expect(sampleImplicitGraph(oscillation, "<=", viewport, 640, 640))
      .toEqual({ contour: "", fill: "", limited: true });
    expect(evaluations).toBeLessThan(18_000);
  });
});
