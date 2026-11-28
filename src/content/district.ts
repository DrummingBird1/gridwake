// District layouts: a grid of city blocks with seeded buildings, an open
// plaza (combat), a substation yard (defense) and a driving route along the
// roads. One layout feeds every mode of a district, so its missions share a
// place. Each district differs in where the plaza and yard sit, how tall and
// dense its towers are, and its route.
// Coordinates: metres on the ground plane, x east, y north, origin at the centre.
import { hashSeed, Rng } from '../core/rng';
import { box, type Box } from '../physics/collide';

export const BLOCKS = 6;
export const BLOCK_SIZE = 28;
export const ROAD_WIDTH = 12;
export const PITCH = BLOCK_SIZE + ROAD_WIDTH;
export const HALF_SIZE = (BLOCKS * BLOCK_SIZE + (BLOCKS + 1) * ROAD_WIDTH) / 2;

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Building {
  readonly box: Box;
  readonly height: number;
}

export interface District {
  readonly id: string;
  readonly halfSize: number;
  /** Road centre lines; the same values on both axes. */
  readonly roadLines: readonly number[];
  readonly buildings: readonly Building[];
  /** Every solid box: buildings, cover, the substation and the outer wall. */
  readonly solids: readonly Box[];
  readonly plaza: Box;
  readonly plazaCover: readonly Box[];
  readonly yard: Box;
  readonly substation: Box;
  readonly depot: Point;
  readonly driveRoute: readonly Point[];
  readonly combatBounds: Box;
}

/** Centre of block i (0..BLOCKS-1) along one axis. */
export function blockCentre(i: number): number {
  return -HALF_SIZE + ROAD_WIDTH + BLOCK_SIZE / 2 + i * PITCH;
}

/** Centre line of road i (0..BLOCKS) along one axis. */
export function roadLine(i: number): number {
  return -HALF_SIZE + ROAD_WIDTH / 2 + i * PITCH;
}

type Crossing = readonly [number, number];

interface Layout {
  /** Seed name: keeps the first district's buildings as they were. */
  readonly seed: string;
  readonly plaza: { readonly i: number; readonly j: number };
  readonly yard: { readonly i: number; readonly j: number };
  /** Blocks closer than this (in blocks, from the centre) get towers. */
  readonly towerReach: number;
  readonly tower: readonly [number, number];
  readonly low: readonly [number, number];
  readonly emptyLots: number;
  readonly depot: Crossing;
  readonly route: readonly Crossing[];
}

export type DistrictKey = 'd1' | 'd2' | 'd3';

export const LAYOUTS: Readonly<Record<DistrictKey, Layout>> = {
  // Dockside: low warehouses around a cluster of towers.
  d1: {
    seed: 'dockside',
    plaza: { i: 2, j: 3 },
    yard: { i: 5, j: 2 },
    towerReach: 2.5,
    tower: [28, 62],
    low: [10, 30],
    emptyLots: 0.12,
    depot: [0, 0],
    route: [
      [1, 0],
      [4, 0],
      [4, 2],
      [1, 2],
      [1, 4],
      [3, 4],
      [3, 6],
      [6, 6],
      [6, 3],
      [5, 3],
    ],
  },
  // The Exchange: dense glass towers, a trading-floor plaza, the yard on the west edge.
  d2: {
    seed: 'exchange',
    plaza: { i: 3, j: 2 },
    yard: { i: 0, j: 4 },
    towerReach: 3.5,
    tower: [36, 78],
    low: [18, 34],
    emptyLots: 0.06,
    depot: [6, 0],
    route: [
      [6, 2],
      [4, 2],
      [4, 0],
      [2, 0],
      [2, 3],
      [5, 3],
      [5, 5],
      [2, 5],
      [1, 5],
      [1, 4],
    ],
  },
  // Summit: sparse, very tall spires on high ground, the yard below the central spire.
  d3: {
    seed: 'summit',
    plaza: { i: 2, j: 1 },
    yard: { i: 3, j: 4 },
    towerReach: 2,
    tower: [60, 110],
    low: [8, 22],
    emptyLots: 0.22,
    depot: [0, 6],
    route: [
      [2, 6],
      [2, 4],
      [0, 4],
      [0, 2],
      [3, 2],
      [3, 0],
      [5, 0],
      [5, 3],
      [4, 3],
      [4, 4],
    ],
  },
};

export function buildDistrict(key: DistrictKey = 'd1'): District {
  const layout = LAYOUTS[key];
  const PLAZA_BLOCK = layout.plaza;
  const YARD_BLOCK = layout.yard;
  const id = layout.seed;
  const rng = new Rng(hashSeed(id));
  const buildings: Building[] = [];
  const lot = BLOCK_SIZE / 2;
  const sidewalk = 2;
  for (let i = 0; i < BLOCKS; i++) {
    for (let j = 0; j < BLOCKS; j++) {
      if ((i === PLAZA_BLOCK.i && j === PLAZA_BLOCK.j) || (i === YARD_BLOCK.i && j === YARD_BLOCK.j)) continue;
      const cx = blockCentre(i);
      const cy = blockCentre(j);
      const towerBlock = Math.abs(i - 2.5) + Math.abs(j - 2.5) < layout.towerReach;
      for (const [lx, ly] of [
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, 1],
      ] as const) {
        if (rng.chance(layout.emptyLots)) continue; // an empty lot
        const maxFoot = lot - sidewalk;
        const width = rng.range(maxFoot * 0.65, maxFoot);
        const depth = rng.range(maxFoot * 0.65, maxFoot);
        const x = cx + lx * (lot / 2) + rng.range(-1, 1) * (maxFoot - width) * 0.5;
        const y = cy + ly * (lot / 2) + rng.range(-1, 1) * (maxFoot - depth) * 0.5;
        const height = towerBlock ? rng.range(layout.tower[0], layout.tower[1]) : rng.range(layout.low[0], layout.low[1]);
        buildings.push({ box: box(x, y, width, depth), height });
      }
    }
  }

  const plaza = box(blockCentre(PLAZA_BLOCK.i), blockCentre(PLAZA_BLOCK.j), BLOCK_SIZE, BLOCK_SIZE);
  const pcx = blockCentre(PLAZA_BLOCK.i);
  const pcy = blockCentre(PLAZA_BLOCK.j);
  const plazaCover = [box(pcx - 6, pcy + 5, 3, 1.2), box(pcx + 6, pcy - 5, 3, 1.2), box(pcx + 7, pcy + 7, 1.2, 3), box(pcx - 8, pcy - 7, 1.2, 3)];

  const yard = box(blockCentre(YARD_BLOCK.i), blockCentre(YARD_BLOCK.j), BLOCK_SIZE, BLOCK_SIZE);
  const substation = box(blockCentre(YARD_BLOCK.i), blockCentre(YARD_BLOCK.j), 8, 6);

  const wall = 4;
  const edge = HALF_SIZE + wall / 2;
  const outer = [
    box(0, edge, HALF_SIZE * 2 + wall * 2, wall),
    box(0, -edge, HALF_SIZE * 2 + wall * 2, wall),
    box(edge, 0, wall, HALF_SIZE * 2 + wall * 2),
    box(-edge, 0, wall, HALF_SIZE * 2 + wall * 2),
  ];

  const road = (i: number): number => roadLine(i);
  // A long loop through the district, ending near the substation.
  const driveRoute: Point[] = layout.route.map(([i, j]) => ({ x: road(i), y: road(j) }));

  return {
    id,
    halfSize: HALF_SIZE,
    roadLines: Array.from({ length: BLOCKS + 1 }, (_, i) => roadLine(i)),
    buildings,
    solids: [...buildings.map((b) => b.box), ...plazaCover, substation, ...outer],
    plaza,
    plazaCover,
    yard,
    substation,
    depot: { x: road(layout.depot[0]), y: road(layout.depot[1]) },
    driveRoute,
    combatBounds: box(pcx, pcy, BLOCK_SIZE + ROAD_WIDTH * 2 - 2, BLOCK_SIZE + ROAD_WIDTH * 2 - 2),
  };
}
