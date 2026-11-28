import type { GraphViewport } from "../../../types/board-canvas";
import type { GraphOperator } from "./expression";

interface Vertex { readonly id: number; readonly x: number; readonly y: number }
interface Sample extends Vertex { readonly value: number }
interface Crossing { readonly vertex: Vertex; readonly root: boolean }
type Segment = readonly [Vertex, Vertex];
type Evaluate = (x: number, y: number) => number;

interface Geometry {
  readonly contour: string;
  readonly fill: string;
  readonly limited: boolean;
}

const MIN_GRID_STEPS = 32;
const MAX_GRID_STEPS = 64;
const EDGE_REFINEMENTS = 12;
const MAX_CROSSINGS = 1024;
const MAX_PATH_LENGTH = 96 * 1024;
const EMPTY_GEOMETRY: Geometry = Object.freeze({ contour: "", fill: "", limited: false });

function gridSteps(pixels: number): number {
  return Math.min(MAX_GRID_STEPS, Math.max(MIN_GRID_STEPS, Math.ceil(pixels / 8)));
}

function coordinate(point: Vertex): string {
  return `${Number(point.x.toFixed(12))} ${Number(point.y.toFixed(12))}`;
}

function polygon(vertices: readonly Vertex[]): string {
  return `M${vertices.map(coordinate).join("L")}Z`;
}

function findCrossing(evaluate: Evaluate, first: Sample, last: Sample, id: number): Crossing | null {
  if (first.value === 0) return { vertex: first, root: true };
  if (last.value === 0) return { vertex: last, root: true };

  const at = (t: number): Vertex => ({ id,
    x: first.x + (last.x - first.x) * t, y: first.y + (last.y - first.y) * t });
  const absFirst = Math.abs(first.value);
  const absLast = Math.abs(last.value);
  const scale = Math.max(absFirst, absLast);
  const endpointError = Math.min(absFirst, absLast);
  let low = 0;
  let high = 1;
  let t = (absFirst / scale) / (absFirst / scale + absLast / scale);
  let best = at(t);
  let bestError = Infinity;

  for (let step = 0; step <= EDGE_REFINEMENTS; step += 1) {
    const vertex = at(t);
    const value = evaluate(vertex.x, vertex.y);
    if (!Number.isFinite(value)) return null;
    const error = Math.abs(value);
    if (error === 0 || error / endpointError <= 0.01) return { vertex, root: true };
    if (error < bestError) { best = vertex; bestError = error; }
    if ((value < 0) === (first.value < 0)) low = t;
    else high = t;
    t = (low + high) / 2;
  }

  // A jump can divide the shaded and unshaded sides. Require a shrinking
  // residual before treating the crossing as a zero for the contour.
  if (bestError / endpointError <= 0.1) return { vertex: best, root: true };
  return { vertex: at(t), root: false };
}

function stitchContour(segments: readonly Segment[]): string {
  const adjacency = new Map<number, { vertex: Vertex; links: Segment[] }>();
  const unique = new Set<string>();
  for (const segment of segments) {
    const [first, last] = segment;
    if (first.id === last.id) continue;
    const key = first.id < last.id ? `${first.id}:${last.id}` : `${last.id}:${first.id}`;
    if (unique.has(key)) continue;
    unique.add(key);
    for (const vertex of segment) {
      const entry = adjacency.get(vertex.id);
      if (entry) entry.links.push(segment);
      else adjacency.set(vertex.id, { vertex, links: [segment] });
    }
  }

  const visited = new Set<Segment>();
  const paths: string[] = [];
  function trace(start: Vertex, first: Segment): void {
    if (visited.has(first)) return;
    const path = [`M${coordinate(start)}`];
    let current = start;
    let segment: Segment | undefined = first;
    while (segment && !visited.has(segment)) {
      visited.add(segment);
      current = segment[0].id === current.id ? segment[1] : segment[0];
      if (current.id === start.id) { path.push("Z"); break; }
      path.push(`L${coordinate(current)}`);
      const links = adjacency.get(current.id)!.links;
      segment = links.length === 2 ? links.find((link) => !visited.has(link)) : undefined;
    }
    paths.push(path.join(""));
  }

  for (const { vertex, links } of adjacency.values()) {
    if (links.length !== 2) for (const link of links) trace(vertex, link);
  }
  for (const { vertex, links } of adjacency.values()) trace(vertex, links[0]);
  return paths.join("");
}

export function sampleImplicitGraph(evaluate: Evaluate, operator: GraphOperator,
  viewport: GraphViewport, width: number, height: number): Geometry {
  const { xMin, xMax, yMin, yMax } = viewport;
  if (![xMin, xMax, yMin, yMax, width, height].every(Number.isFinite) ||
    xMin >= xMax || yMin >= yMax || width <= 0 || height <= 0) return EMPTY_GEOMETRY;

  const columns = gridSteps(width);
  const rows = gridSteps(height);
  const stride = columns + 1;
  const xStep = (xMax - xMin) / columns;
  const yStep = (yMax - yMin) / rows;
  const direction = operator === ">" || operator === ">=" ? -1 : 1;
  const sample = (x: number, y: number): number => direction * evaluate(x, y);
  const shading = operator !== "=";
  const inclusive = operator !== "<" && operator !== ">";
  const includes = (value: number): boolean => value < 0 || (inclusive && value === 0);

  const samples = Array.from({ length: (rows + 1) * stride }, (_, id): Sample => {
    const column = id % stride;
    const row = Math.floor(id / stride);
    const x = column === columns ? xMax : xMin + column * xStep;
    const y = row === rows ? yMax : yMin + row * yStep;
    return { id, x, y, value: sample(x, y) };
  });
  const crossings = new Map<number, Crossing | null>();
  const fill: string[] = [];
  const segments: Segment[] = [];

  function crossing(first: Sample, last: Sample): Crossing | null {
    const horizontal = Math.abs(first.id - last.id) === 1;
    const id = samples.length + 2 * Math.min(first.id, last.id) + Number(horizontal);
    if (!crossings.has(id)) crossings.set(id, findCrossing(sample, first, last, id));
    return crossings.get(id) ?? null;
  }

  function addContour(first: Crossing, last: Crossing): void {
    if (first.root && last.root) segments.push([first.vertex, last.vertex]);
  }

  for (let row = 0; row < rows; row += 1) {
    const offset = row * stride;
    let run = -1;
    function endRun(column: number): void {
      if (run < 0) return;
      fill.push(polygon([samples[offset + run], samples[offset + column],
        samples[offset + stride + column], samples[offset + stride + run]]));
      run = -1;
    }

    for (let column = 0; column < columns; column += 1) {
      const id = offset + column;
      const corners = [samples[id], samples[id + 1], samples[id + stride + 1], samples[id + stride]];
      const finite = corners.every((corner) => Number.isFinite(corner.value));
      const signs = corners.map((corner) => includes(corner.value));
      const count = signs.filter(Boolean).length;
      if (finite && shading && count === 4) {
        if (run < 0) run = column;
        continue;
      }
      endRun(column);
      if (!finite || count === 0 || count === 4) continue;

      const edges: (Crossing | null)[] = [];
      let valid = true;
      for (let side = 0; side < 4; side += 1) {
        const next = (side + 1) % 4;
        const changed = signs[side] !== signs[next];
        const edge = changed ? crossing(corners[side], corners[next]) : null;
        if (crossings.size > MAX_CROSSINGS) return { ...EMPTY_GEOMETRY, limited: true };
        if (changed && !edge) { valid = false; break; }
        edges.push(edge);
      }
      if (!valid) continue;

      const active = edges.filter((edge): edge is Crossing => edge !== null);
      // An alternating cell has four intersections. The center decides
      // which opposite corners share the filled part of the cell.
      const ambiguous = active.length === 4;
      const center = ambiguous ? sample(corners[0].x + xStep / 2, corners[0].y + yStep / 2) : 0;
      if (!Number.isFinite(center)) continue;
      const joined = ambiguous && includes(center);

      if (shading && (!ambiguous || joined)) {
        const vertices: Vertex[] = [];
        corners.forEach((corner, side) => {
          if (signs[side]) vertices.push(corner);
          const edge = edges[side];
          if (edge) vertices.push(edge.vertex);
        });
        fill.push(polygon(vertices));
      }

      if (!ambiguous) {
        addContour(active[0], active[1]);
        continue;
      }
      corners.forEach((corner, side) => {
        if (signs[side] === joined) return;
        const before = edges[(side + 3) % 4]!;
        const after = edges[side]!;
        addContour(before, after);
        if (shading && !joined) fill.push(polygon([before.vertex, corner, after.vertex]));
      });
    }
    endRun(columns);
  }

  const contour = stitchContour(segments);
  const fillPath = fill.join("");
  if (contour.length + fillPath.length > MAX_PATH_LENGTH) return { ...EMPTY_GEOMETRY, limited: true };
  return { contour, fill: fillPath, limited: false };
}
