// M9: van paint and save version 7. (Traffic lights and the runner job have
// their own tests next to their sims.)
import { describe, expect, it } from 'vitest';
import { buyPaint, EMPTY_GARAGE, earn, loadout, PAINT_COST, PAINTS } from '../src/game/economy';
import { parseSaveText } from '../src/save/store';
import { buildDistrict } from '../src/content/district';
import { buildRoadGraph } from '../src/content/roads';
import { Rng } from '../src/core/rng';
import { createDriver, stepDriver } from '../src/modes/drive/sim/driver';
import { hasLights, LIGHT_PERIOD, LIGHTS, signalAt } from '../src/modes/drive/sim/lights';

describe('van paint', () => {
  it('costs credits each time, cannot rebuy the current paint, and reaches the loadout', () => {
    expect(buyPaint(EMPTY_GARAGE, 'ember')).toEqual({ ok: false, reason: 'credits' });
    const g = earn(EMPTY_GARAGE, 100);
    expect(buyPaint(g, 'depot')).toEqual({ ok: false, reason: 'same' });
    const bought = buyPaint(g, 'ember');
    expect(bought.ok).toBe(true);
    if (!bought.ok) return;
    expect(bought.garage.credits).toBe(100 - PAINT_COST);
    expect(loadout(bought.garage).paint).toEqual(PAINTS.ember);
  });
});

describe('traffic lights', () => {
  const graph = buildRoadGraph(buildDistrict());

  it('only four-way crossings have lights, and the two axes are never open together', () => {
    const lit = graph.nodes.filter(hasLights);
    expect(lit.length).toBe(25);
    expect(graph.nodes.filter((n) => !hasLights(n)).every((n) => signalAt(n, 'ns', 123) === 'green')).toBe(true);
    for (const node of lit) {
      let sawGreen = { ns: false, ew: false };
      for (let t = 0; t < LIGHT_PERIOD; t++) {
        const ns = signalAt(node, 'ns', t);
        const ew = signalAt(node, 'ew', t);
        expect(ns !== 'red' && ew !== 'red').toBe(false);
        if (ns === 'green') sawGreen = { ...sawGreen, ns: true };
        if (ew === 'green') sawGreen = { ...sawGreen, ew: true };
      }
      expect(sawGreen).toEqual({ ns: true, ew: true });
    }
  });

  it('traffic waits at the line on red and goes on green', () => {
    const node = graph.nodes.find((n) => hasLights(n))!;
    const from = graph.nodes.find((n) => n.x === node.x && n.y === node.y - 40)!;
    // A tick when north-south is red at this crossing.
    let red = 0;
    while (signalAt(node, 'ns', red) !== 'red') red++;
    const d = createDriver(graph, new Rng(1), 1, from.id, node.id, 'traffic');
    for (let t = 0; t < 300; t++) stepDriver(d, graph, new Rng(2), null, [], null, { graph, tick: red }, null);
    const gap = node.y - d.car.y;
    expect(Math.abs(d.car.speed)).toBeLessThan(0.5);
    expect(gap).toBeGreaterThan(LIGHTS.stopLine - 2);
    expect(d.queued).toBe(true);
    let green = red;
    while (signalAt(node, 'ns', green) !== 'green') green++;
    for (let t = 0; t < 240; t++) stepDriver(d, graph, new Rng(2), null, [], null, { graph, tick: green + t }, null);
    expect(d.car.y).toBeGreaterThan(node.y);
  });

  it('a fleeing van ignores the lights', () => {
    const node = graph.nodes.find((n) => hasLights(n))!;
    const from = graph.nodes.find((n) => n.x === node.x && n.y === node.y - 40)!;
    let red = 0;
    while (signalAt(node, 'ns', red) !== 'red') red++;
    const d = createDriver(graph, new Rng(1), 1, from.id, node.id, 'fleeing');
    for (let t = 0; t < 300; t++) stepDriver(d, graph, new Rng(2), null, [], { x: from.x, y: from.y - 200 }, { graph, tick: red }, null);
    expect(d.queued).toBe(false);
  });
});

describe('save version 7', () => {
  it('a version 6 save gets the depot paint', async () => {
    const { default: text } = await import('./fixtures/save-v6.json?raw');
    const parsed = parseSaveText(text);
    expect(parsed.kind === 'ok' && parsed.data.garage.paint).toBe('depot');
  });

  it('the version 7 sample keeps its paint and its runner record', async () => {
    const { default: text } = await import('./fixtures/save-v7.json?raw');
    const parsed = parseSaveText(text);
    expect(parsed.kind).toBe('ok');
    if (parsed.kind !== 'ok') return;
    expect(parsed.data.garage.paint).toBe('ember');
    expect(parsed.data.stats.jobs['call-runner']?.finishes).toBe(1);
  });

  it('an unknown paint falls back to the depot colours', () => {
    const text = JSON.stringify({ format: 'gridwake-save', version: 7, data: { garage: { paint: 'gold-leaf' } } });
    const parsed = parseSaveText(text);
    expect(parsed.kind === 'ok' && parsed.data.garage.paint).toBe('depot');
  });
});
