import { describe, expect, it } from 'vitest';
import { FixedStepper } from '../src/core/loop';
import { createCipher, decoded, rotate, stepCipher } from '../src/modes/hack/sim/cipher';
import { createMemory, MEMORY, roundLength, shownAt, stepMemory, type MemoryState } from '../src/modes/hack/sim/memory';
import { applySolution, updateFlow } from '../src/modes/hack/sim/pipes';
import { createSession, IDLE_HACK, nextNode, SESSION, stepSession, type HackInput, type SessionState } from '../src/modes/hack/sim/session';
import { createWorm, currentStepTicks, stepWorm, WORM, type WormState } from '../src/modes/hack/sim/worm';

describe('decode', () => {
  it('rotates within the alphabet and leaves spaces alone', () => {
    expect(rotate('GRID RELAY', 3)).toBe('JULG UHODB');
    expect(rotate(rotate('SIGNAL', 11), -11)).toBe('SIGNAL');
  });

  it('is solved by dialling the right shift and committing; a wrong commit is a mistake', () => {
    const c = createCipher(4);
    stepCipher(c, 0, true);
    expect(c.mistakes).toBe(1);
    for (let i = 0; i < c.shift; i++) {
      stepCipher(c, 1, false);
      stepCipher(c, 0, false);
    }
    expect(decoded(c)).toBe(c.plain);
    expect(stepCipher(c, 0, true)).toContain('solved');
  });

  it('times out in ticks', () => {
    const c = createCipher(4, 1);
    let ev: string[] = [];
    for (let t = 0; t < 60; t++) ev = stepCipher(c, 0, false);
    expect(ev).toContain('timeout');
  });
});

/** Recall bot: waits for the show to end, then enters the sequence. */
function recallBot(m: MemoryState): { dx: number; dy: number; pick: boolean; clickNode?: number } {
  if (m.phase !== 'input') return { dx: 0, dy: 0, pick: false };
  return { dx: 0, dy: 0, pick: false, clickNode: m.sequence[m.entered] as number };
}

describe('recall', () => {
  it('never shows the same node twice in a row', () => {
    for (let seed = 1; seed < 200; seed++) {
      const m = createMemory(seed);
      for (let i = 1; i < m.sequence.length; i++) expect(m.sequence[i]).not.toBe(m.sequence[i - 1]);
    }
  });

  it('shows the round, then accepts it, round after round', () => {
    const m = createMemory(9);
    expect(shownAt(m, 0)).toBe(-1);
    expect(shownAt(m, MEMORY.leadTicks)).toBe(m.sequence[0]);
    let ev: string[] = [];
    for (let t = 0; t < 60 * 60 && !ev.includes('solved'); t++) ev = stepMemory(m, recallBot(m));
    expect(m.solved).toBe(true);
    expect(m.round).toBe(MEMORY.rounds.length - 1);
  });

  it('replays a round after a wrong pick, and fails after too many', () => {
    const m = createMemory(9);
    while (m.phase === 'show') stepMemory(m, { dx: 0, dy: 0, pick: false });
    const wrong = (m.sequence[0]! + 1) % 9;
    stepMemory(m, { dx: 0, dy: 0, pick: false, clickNode: wrong });
    expect(m.phase).toBe('show');
    expect(roundLength(m)).toBe(MEMORY.rounds[0]);
    for (let i = 1; i < MEMORY.maxMistakes; i++) {
      while ((m.phase as string) === 'show') stepMemory(m, { dx: 0, dy: 0, pick: false });
      stepMemory(m, { dx: 0, dy: 0, pick: false, clickNode: wrong });
    }
    expect(m.failed).toBe(true);
  });
});

/** Worm bot: turn toward the packet, avoid the walls, the body, sentinels and the border. */
function wormBot(w: WormState): [number, number] {
  const head = w.body[0]!;
  const blocked = new Set([...w.body.slice(0, -1), ...w.walls].map((c) => c.y * WORM.cols + c.x));
  for (const s of w.sentinels) {
    blocked.add(s.y * WORM.cols + s.x);
    blocked.add((s.y + s.dy * s.dir) * WORM.cols + (s.x + s.dx * s.dir));
  }
  const free = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < WORM.cols && y < WORM.rows && !blocked.has(y * WORM.cols + x);
  const options: Array<[number, number]> = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];
  // Space to move on after the step (avoid dead ends).
  const room = (x: number, y: number): number => {
    const seen = new Set<number>([y * WORM.cols + x]);
    const queue = [[x, y]];
    while (queue.length > 0 && seen.size < 60) {
      const [cx, cy] = queue.shift()!;
      for (const [dx, dy] of options) {
        const nx = cx! + dx;
        const ny = cy! + dy;
        if (free(nx, ny) && !seen.has(ny * WORM.cols + nx)) {
          seen.add(ny * WORM.cols + nx);
          queue.push([nx, ny]);
        }
      }
    }
    return seen.size;
  };
  let best: [number, number] = [w.dirX, w.dirY];
  let bestScore = -Infinity;
  for (const [dx, dy] of options) {
    if (dx === -w.dirX && dy === -w.dirY) continue;
    const nx = head.x + dx;
    const ny = head.y + dy;
    if (!free(nx, ny)) continue;
    const r = room(nx, ny);
    const d = Math.abs(w.packet.x - nx) + Math.abs(w.packet.y - ny);
    const score = (r >= 30 ? 1000 : r * 20) - d;
    if (score > bestScore) {
      bestScore = score;
      best = [dx, dy];
    }
  }
  return best[0] === w.dirX && best[1] === w.dirY ? [0, 0] : best;
}

function playWorm(seed: number): WormState {
  const w = createWorm(seed);
  let pending: [number, number] = [0, 0];
  while (w.outcome === 'running') {
    // Decide once per step, just before it happens.
    pending = w.stepTimer === 1 && w.turns.length === 0 ? wormBot(w) : [0, 0];
    stepWorm(w, pending[0], pending[1]);
  }
  return w;
}

describe('crawl', () => {
  it('a bot collects every packet on most seeds', () => {
    let done = 0;
    for (let seed = 1; seed <= 20; seed++) if (playWorm(seed).outcome === 'done') done++;
    expect(done).toBeGreaterThanOrEqual(14);
  });

  it('crashes into the border when left alone, never earlier than it should', () => {
    const w = createWorm(3);
    while (w.outcome === 'running') stepWorm(w, 0, 0);
    expect(w.outcome).toBe('crashed');
    expect(w.body[0]!.x).toBe(WORM.cols - 1);
  });

  it('ignores a reverse turn and keeps two quick turns', () => {
    const w = createWorm(3);
    stepWorm(w, -1, 0);
    expect(w.turns).toHaveLength(0);
    stepWorm(w, 0, -1);
    stepWorm(w, -1, 0);
    expect(w.turns).toEqual([
      [0, -1],
      [-1, 0],
    ]);
  });

  it('moving into the cell the tail is leaving is allowed', () => {
    const w = createWorm(3);
    // Coil into a square: up, left, down puts the head where the tail was.
    w.body.splice(0, w.body.length, { x: 6, y: 7 }, { x: 6, y: 6 }, { x: 5, y: 6 }, { x: 5, y: 7 });
    w.dirX = 0;
    w.dirY = 1;
    w.turns.length = 0;
    w.turns.push([-1, 0]);
    w.stepTimer = 1;
    expect(stepWorm(w, 0, 0)).not.toContain('crash');
  });

  it('new firewalls never land on the worm or next to its head', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const w = createWorm(seed);
      while (w.outcome === 'running') {
        const p = w.stepTimer === 1 && w.turns.length === 0 ? wormBot(w) : ([0, 0] as [number, number]);
        const before = w.walls.length;
        stepWorm(w, p[0], p[1]);
        for (const c of w.walls.slice(before)) {
          expect(w.body.some((b) => b.x === c.x && b.y === c.y)).toBe(false);
          const head = w.body[0]!;
          expect(Math.abs(c.x - head.x) + Math.abs(c.y - head.y)).toBeGreaterThanOrEqual(WORM.wallSafeDistance);
        }
      }
    }
  });

  it('power-ups: slow lengthens the step, phase passes one firewall, trim shortens the worm', () => {
    const take = (kind: 'slow' | 'phase' | 'trim'): WormState => {
      const w = createWorm(3);
      const head = w.body[0]!;
      w.power = { kind, at: { x: head.x + 1, y: head.y }, life: 100 };
      w.stepTimer = 1;
      expect(stepWorm(w, 0, 0)).toContain('power');
      return w;
    };
    const slow = take('slow');
    expect(currentStepTicks(slow)).toBe(WORM.stepTicks + WORM.slowExtra);
    const trim = take('trim');
    expect(trim.body.length).toBe(Math.max(2, WORM.startLength - WORM.trim));
    const phase = take('phase');
    const h = phase.body[0]!;
    phase.walls.push({ x: h.x + 1, y: h.y });
    phase.stepTimer = 1;
    expect(stepWorm(phase, 0, 0)).toContain('phase-used');
    expect(phase.outcome).toBe('running');
    phase.walls.push({ x: phase.body[0]!.x + 1, y: phase.body[0]!.y });
    phase.stepTimer = 1;
    expect(stepWorm(phase, 0, 0)).toContain('crash');
  });

  it('replays identically from the same seed, sentinels included', () => {
    const a = playWorm(11);
    const b = playWorm(11);
    expect(a.ticks).toBe(b.ticks);
    expect(a.sentinels).toEqual(b.sentinels);
    expect(a.walls).toEqual(b.walls);
  });
});

/** Session bot: opens the next node and solves whatever puzzle it is. */
function sessionBot(s: SessionState): HackInput {
  if (!s.active) return { ...IDLE_HACK, command: nextNode(s) };
  const p = s.active.puzzle;
  if (p.kind === 'route') {
    // The test sets the board one turn short of solved; one click on the source tile finishes it.
    return { ...IDLE_HACK, clickCell: { x: 0, y: p.state.sourceRow, back: false } };
  }
  if (p.kind === 'decode') {
    if (p.state.guess !== p.state.shift) return { ...IDLE_HACK, px: 1 };
    return { ...IDLE_HACK, confirm: true };
  }
  if (p.kind === 'recall') {
    const b = recallBot(p.state);
    return { ...IDLE_HACK, ...(b.clickNode !== undefined ? { clickNode: b.clickNode } : {}) };
  }
  const w = p.state;
  const turn = w.stepTimer === 1 && w.turns.length === 0 ? wormBot(w) : [0, 0];
  return { ...IDLE_HACK, px: turn[0]!, py: turn[1]! };
}

describe('breach session', () => {
  it('opens nodes only in order', () => {
    const s = createSession('breach-relay', 1);
    expect(stepSession(s, { ...IDLE_HACK, command: 2 })).toContain('denied');
    expect(stepSession(s, { ...IDLE_HACK, command: 0 })).toContain('open');
  });

  it('a wrong decode raises the alarm, and a full alarm traces the session', () => {
    const s = createSession('breach-relay', 1);
    stepSession(s, { ...IDLE_HACK, command: 0 });
    let traced = false;
    for (let i = 0; i < SESSION.alarmMax; i++) {
      const p = s.active!.puzzle;
      if (p.kind === 'decode' && p.state.guess === p.state.shift) stepSession(s, { ...IDLE_HACK, px: 1 });
      if (stepSession(s, { ...IDLE_HACK, confirm: true }).includes('traced')) traced = true;
    }
    expect(traced).toBe(true);
    expect(s.outcome).toBe('traced');
  });

  it('the cloak upgrade gives the alarm one more step', () => {
    expect(createSession('d3-breach', 1, 1).alarmMax).toBe(SESSION.alarmMax + 1);
  });

  it('doing nothing at the terminal is traced when the session runs out', () => {
    const s = createSession('breach-relay', 1);
    let ev: string[] = [];
    while (s.outcome === 'running') ev = stepSession(s, IDLE_HACK);
    expect(ev).toContain('traced');
    expect(s.ticks).toBe(s.limit);
  });

  it.each(['breach-vault', 'd2-breach', 'd3-breach'] as const)('a bot cracks every node of %s', (id) => {
    // The route board is set one turn short of solved, so the bot's click solves it.
    const s = createSession(id, 5);
    for (let t = 0; t < 60 * 900 && s.outcome === 'running'; t++) {
      const p = s.active?.puzzle;
      if (p?.kind === 'route') {
        applySolution(p.state);
        p.state.tiles[p.state.sourceRow * p.state.width]!.rot = (p.state.tiles[p.state.sourceRow * p.state.width]!.rot + 3) % 4;
        updateFlow(p.state);
      }
      stepSession(s, sessionBot(s));
    }
    expect(s.outcome).toBe('done');
    expect(s.done.every(Boolean)).toBe(true);
  });

  it('replays the same session from the same seed, and differently from another', () => {
    const run = (seed: number) => {
      const s = createSession('breach-vault', seed);
      const seen: string[] = [];
      for (let t = 0; t < 60 * 200 && s.outcome === 'running'; t++) {
        const p = s.active?.puzzle;
        if (p?.kind === 'route') {
          applySolution(p.state);
          p.state.tiles[p.state.sourceRow * p.state.width]!.rot = (p.state.tiles[p.state.sourceRow * p.state.width]!.rot + 3) % 4;
          updateFlow(p.state);
        }
        if (p?.kind === 'decode' && seen.length < 4) seen.push(p.state.cipher);
        stepSession(s, sessionBot(s));
      }
      return { ticks: s.ticks, outcome: s.outcome, cipher: seen[0], alarm: s.alarm };
    };
    expect(run(8)).toEqual(run(8));
    expect(run(8).cipher).not.toBe(run(9).cipher);
  });

  it('timers stand still while the session is not stepped (pause)', () => {
    const s = createSession('breach-vault', 2);
    stepSession(s, { ...IDLE_HACK, command: 0 });
    const p = s.active!.puzzle;
    const before = p.kind === 'route' ? p.state.ticks : -1;
    // A paused game simply does not step; with a fixed stepper, paused time produces no ticks.
    const stepper = new FixedStepper();
    stepper.setPaused(true);
    expect(stepper.advance(30).steps).toBe(0);
    expect(p.kind === 'route' ? p.state.ticks : -1).toBe(before);
  });
});

describe('breach board', () => {
  it('opens after the first clean line and scores a clean session higher', async () => {
    const { breachesOpen, isBreach, isJobId } = await import('../src/game/jobs');
    const { sessionScore } = await import('../src/modes/hack/sim/session');
    expect(breachesOpen({ completed: ['d1-arrive'] } as never)).toBe(false);
    expect(breachesOpen({ completed: ['d1-arrive', 'd1-breach'] } as never)).toBe(true);
    expect(isJobId('breach-vault') && isBreach('breach-vault')).toBe(true);
    const clean = createSession('breach-relay', 3);
    const noisy = createSession('breach-relay', 3);
    noisy.alarm = 3;
    expect(sessionScore(clean)).toBeGreaterThan(sessionScore(noisy));
  });
});
