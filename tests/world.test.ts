import { describe, expect, it } from 'vitest';
import { buildDistrict, HALF_SIZE, ROAD_WIDTH } from '../src/content/district';
import { hashSeed, Rng } from '../src/core/rng';
import { GridCursor } from '../src/core/cursor';
import { box, StaticWorld } from '../src/physics/collide';

describe('Rng', () => {
  it('replays the same sequence from the same seed', () => {
    const a = new Rng(42);
    const b = new Rng(42);
    for (let i = 0; i < 100; i++) expect(a.next()).toBe(b.next());
  });

  it('stays in range and covers it', () => {
    const rng = new Rng(hashSeed('range'));
    const seen = new Set<number>();
    for (let i = 0; i < 2000; i++) {
      const v = rng.int(1, 6);
      expect(v).toBeGreaterThanOrEqual(1);
      expect(v).toBeLessThanOrEqual(6);
      seen.add(v);
      const f = rng.next();
      expect(f).toBeGreaterThanOrEqual(0);
      expect(f).toBeLessThan(1);
    }
    expect(seen.size).toBe(6);
  });

  it('shuffles without losing items, and refuses an empty pick', () => {
    const items = [1, 2, 3, 4, 5, 6, 7];
    expect(new Rng(1).shuffle([...items]).sort()).toEqual(items);
    expect(() => new Rng(1).pick([])).toThrow(RangeError);
  });

  it('hashes names to stable seeds', () => {
    expect(hashSeed('dockside')).toBe(hashSeed('dockside'));
    expect(hashSeed('dockside')).not.toBe(hashSeed('docksidE'));
  });
});

describe('StaticWorld', () => {
  const wall = new StaticWorld([box(0, 0, 0.4, 20)]);

  it('pushes a circle out of a box', () => {
    const r = wall.resolveCircle(0.3, 0, 0.5);
    expect(r.hit).toBe(true);
    expect(r.x).toBeCloseTo(0.7, 6);
    expect(r.nx).toBe(1);
  });

  it('pushes a circle whose centre is inside a box out along the shortest axis', () => {
    const r = new StaticWorld([box(0, 0, 4, 4)]).resolveCircle(1.5, 0.2, 0.5);
    expect(r.x).toBeCloseTo(2.5, 6);
  });

  it('does not let a fast mover tunnel through a thin wall', () => {
    const r = wall.moveCircle(-3, 0, 40, 0, 0.5);
    expect(r.hit).toBe(true);
    expect(r.x).toBeLessThan(0);
  });

  it('casts rays against boxes', () => {
    expect(wall.raycast(-5, 0, 5, 0)).toBeCloseTo((5 - 0.2) / 10, 6);
    expect(wall.raycast(-5, 11, 5, 11)).toBeNull();
    expect(wall.sees(-5, 0, -1, 0)).toBe(true);
    expect(wall.sees(-5, 0, 5, 0)).toBe(false);
  });

  it('finds each box once in a query across many cells', () => {
    const world = new StaticWorld([box(0, 0, 100, 100)], 8);
    expect(world.query(-60, -60, 60, 60)).toHaveLength(1);
  });
});

describe('district layout', () => {
  const district = buildDistrict();
  const world = new StaticWorld(district.solids);

  it('is the same every time', () => {
    expect(buildDistrict()).toEqual(district);
  });

  it('keeps the depot and every checkpoint on open road', () => {
    expect(world.blocked(district.depot.x, district.depot.y, 2)).toBe(false);
    for (const p of district.driveRoute) {
      expect(world.blocked(p.x, p.y, ROAD_WIDTH / 2 - 1), `${p.x},${p.y}`).toBe(false);
      expect(Math.abs(p.x)).toBeLessThan(HALF_SIZE);
      expect(Math.abs(p.y)).toBeLessThan(HALF_SIZE);
    }
  });

  it('leaves straight road between consecutive checkpoints', () => {
    const route = [district.depot, ...district.driveRoute];
    for (let i = 1; i < route.length; i++) {
      const a = route[i - 1]!;
      const b = route[i]!;
      expect(a.x === b.x || a.y === b.y, `leg ${i} is axis-aligned`).toBe(true);
      expect(world.sees(a.x, a.y, b.x, b.y), `leg ${i} is clear`).toBe(true);
    }
  });

  it('keeps buildings off the roads and inside the district', () => {
    for (const b of district.buildings) {
      expect(b.box.minX).toBeGreaterThan(-HALF_SIZE);
      expect(b.box.maxX).toBeLessThan(HALF_SIZE);
      for (const line of district.roadLines) {
        const half = ROAD_WIDTH / 2;
        expect(b.box.maxX <= line - half || b.box.minX >= line + half).toBe(true);
        expect(b.box.maxY <= line - half || b.box.minY >= line + half).toBe(true);
      }
    }
  });
});

describe('GridCursor', () => {
  it('moves once, then repeats after a delay while held, and stays on the grid', () => {
    const cursor = new GridCursor(0, 0, 4, 3);
    const moves: number[] = [];
    for (let tick = 0; tick < 40; tick++) if (cursor.step({ dx: 1, dy: 0 })) moves.push(tick);
    expect(moves[0]).toBe(0);
    expect(moves[1]).toBe(18);
    expect(cursor.x).toBe(3);
    expect(cursor.step({ dx: 0, dy: 0 })).toBe(false);
    expect(cursor.step({ dx: 0, dy: 1 })).toBe(true);
    expect(cursor.y).toBe(1);
  });
});
