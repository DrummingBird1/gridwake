// The runner: someone whose implant is running the corrupted update, fleeing
// through the blocks. Nobody gets hurt: Noga keeps close until the runner is
// out of breath and stops, then stays beside them a moment to reset the
// implant. The runner heads for the edge point farthest from Noga, re-planning
// every few seconds; stamina drains while Noga is close and recovers at a
// distance. Pure and deterministic, in ticks.
import { STEP_SECONDS } from '../../../core/loop';
import { secondsToTicks } from '../../../core/ticks';
import type { Point } from '../../../content/district';
import type { StaticWorld } from '../../../physics/collide';
import { flowDirection, flowTo, type FlowField, type NavGrid } from '../../../physics/nav';

export const RUNNER = {
  speed: 5.6,
  radius: 0.45,
  staminaMax: 100,
  /** Stamina lost per second while Noga is within `nearRange`. */
  drainNear: 22,
  nearRange: 7,
  /** Stamina regained per second while Noga is farther than `farRange`. */
  regenFar: 8,
  farRange: 14,
  resetRange: 2.2,
  resetTicks: secondsToTicks(0.8),
  repathTicks: secondsToTicks(2.5),
  limitSeconds: 150,
  startGap: 16,
} as const;

export interface RunnerState {
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  stamina: number;
  status: 'fleeing' | 'spent' | 'reset';
  /** Ticks Noga has stayed beside the spent runner. */
  resetProgress: number;
  goal: Point;
  goalAge: number;
  flow: FlowField | null;
}

export type RunnerEvent = 'runner-spent' | 'runner-reset';

export function createRunner(start: Point): RunnerState {
  return { x: start.x, y: start.y, prevX: start.x, prevY: start.y, stamina: RUNNER.staminaMax, status: 'fleeing', resetProgress: 0, goal: start, goalAge: 0, flow: null };
}

/** The edge point farthest from Noga, preferring ones the runner can reach soon. */
export function pickGoal(runner: RunnerState, player: Point, spawns: readonly Point[]): Point {
  let best = spawns[0] ?? { x: runner.x, y: runner.y };
  let bestScore = -Infinity;
  for (const p of spawns) {
    const score = Math.hypot(p.x - player.x, p.y - player.y) - 0.35 * Math.hypot(p.x - runner.x, p.y - runner.y);
    if (score > bestScore) {
      bestScore = score;
      best = p;
    }
  }
  return best;
}

export function stepRunner(runner: RunnerState, nav: NavGrid, world: StaticWorld, player: Point, spawns: readonly Point[]): RunnerEvent[] {
  const events: RunnerEvent[] = [];
  runner.prevX = runner.x;
  runner.prevY = runner.y;
  const dist = Math.hypot(player.x - runner.x, player.y - runner.y);
  if (runner.status === 'reset') return events;
  if (runner.status === 'spent') {
    if (dist < RUNNER.resetRange) {
      if (++runner.resetProgress >= RUNNER.resetTicks) {
        runner.status = 'reset';
        events.push('runner-reset');
      }
    } else runner.resetProgress = Math.max(0, runner.resetProgress - 1);
    return events;
  }

  // Breath: close pursuit wears the runner out; distance lets them recover.
  if (dist < RUNNER.nearRange) runner.stamina -= RUNNER.drainNear * STEP_SECONDS;
  else if (dist > RUNNER.farRange) runner.stamina = Math.min(RUNNER.staminaMax, runner.stamina + RUNNER.regenFar * STEP_SECONDS);
  if (runner.stamina <= 0) {
    runner.stamina = 0;
    runner.status = 'spent';
    events.push('runner-spent');
    return events;
  }

  if (--runner.goalAge <= 0 || !runner.flow || Math.hypot(runner.goal.x - runner.x, runner.goal.y - runner.y) < 3) {
    runner.goal = pickGoal(runner, player, spawns);
    runner.flow = flowTo(nav, runner.goal.x, runner.goal.y);
    runner.goalAge = RUNNER.repathTicks;
  }
  const dir = flowDirection(runner.flow, runner.x, runner.y);
  if (dir) {
    const length = Math.hypot(dir.x, dir.y) || 1;
    const step = RUNNER.speed * STEP_SECONDS;
    const moved = world.moveCircle(runner.x, runner.y, (dir.x / length) * step, (dir.y / length) * step, RUNNER.radius);
    runner.x = moved.x;
    runner.y = moved.y;
  }
  return events;
}
