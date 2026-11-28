// The district's road network as a graph: every road crossing is a node,
// neighbouring crossings are linked. Traffic drives on the right-hand lane.
// Pure.
import type { District, Point } from './district';

export const LANE_OFFSET = 2.8;

export interface RoadNode {
  readonly id: number;
  readonly i: number;
  readonly j: number;
  readonly x: number;
  readonly y: number;
  readonly links: readonly number[];
}

export interface RoadGraph {
  readonly nodes: readonly RoadNode[];
  readonly size: number;
}

export function buildRoadGraph(district: District): RoadGraph {
  const lines = district.roadLines;
  const size = lines.length;
  const id = (i: number, j: number): number => j * size + i;
  const nodes: RoadNode[] = [];
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const links: number[] = [];
      if (i > 0) links.push(id(i - 1, j));
      if (i < size - 1) links.push(id(i + 1, j));
      if (j > 0) links.push(id(i, j - 1));
      if (j < size - 1) links.push(id(i, j + 1));
      nodes.push({ id: id(i, j), i, j, x: lines[i] as number, y: lines[j] as number, links });
    }
  }
  return { nodes, size };
}

/** Point on the right-hand lane of the road from a to b, at fraction t. */
export function lanePoint(a: Point, b: Point, t: number, offset = LANE_OFFSET): Point {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy) || 1;
  // Right of travel: rotate the direction a quarter turn clockwise.
  const rx = dy / length;
  const ry = -dx / length;
  return { x: a.x + dx * t + rx * offset, y: a.y + dy * t + ry * offset };
}

export function nearestNode(graph: RoadGraph, x: number, y: number): RoadNode {
  let best = graph.nodes[0] as RoadNode;
  let bestD = Infinity;
  for (const node of graph.nodes) {
    const d = (node.x - x) ** 2 + (node.y - y) ** 2;
    if (d < bestD) {
      bestD = d;
      best = node;
    }
  }
  return best;
}

/** Breadth-first path of node ids from one crossing to another (inclusive). */
export function roadPath(graph: RoadGraph, from: number, to: number): number[] {
  const previous = new Map<number, number>([[from, from]]);
  const queue = [from];
  while (queue.length > 0) {
    const current = queue.shift() as number;
    if (current === to) break;
    for (const next of graph.nodes[current]?.links ?? []) {
      if (previous.has(next)) continue;
      previous.set(next, current);
      queue.push(next);
    }
  }
  if (!previous.has(to)) return [];
  const path = [to];
  while (path[0] !== from) path.unshift(previous.get(path[0] as number) as number);
  return path;
}
