// Driving as a GameMode: the campaign's Night Run, and the courier jobs on the
// living street. Input mapping, sound, HUD and the one-time outcome.
import type { GameMode } from '../../core/mode';
import { STEP_SECONDS } from '../../core/loop';
import { healthFraction } from '../../game/damage';
import { ghostPose, type Ghost } from '../../game/ghost';
import type { MissionOutcome } from '../../game/mission';
import type { MessageKey } from '../../i18n';
import { axis, type ModeContext, type PlayFrame } from '../../kit/context';
import type { Meter } from '../../ui/mission-hud';
import { CAR, type CarInput } from './sim/car';
import { createJob, finishGhost, JOB_RULES, medalFor, stepJob, type JobEvent, type JobId, type JobState } from './sim/jobs';
import { createRun, RUN, stepRun, type RunState } from './sim/run';
import type { StreetWorld } from './sim/street';
import type { StaticWorld } from '../../physics/collide';
import { DriveView, type DriveFrame } from './view/drive-view';

/** In-car radio: each station is one of the synthesized music moods, or off. */
export const RADIO = [
  { id: 'grid', mood: 'drive' },
  { id: 'harbour', mood: 'hub' },
  { id: 'overdrive', mood: 'finale' },
  { id: 'night', mood: 'menu' },
  { id: 'off', mood: 'off' },
] as const;

export type DriveScenario =
  | { readonly kind: 'run' }
  | { readonly kind: 'job'; readonly id: JobId; readonly traffic: number; readonly ghost: Ghost | null };

function carInput(frame: PlayFrame): CarInput {
  const a = frame.actions;
  return {
    throttle: Math.max(a.value.moveUp, a.value.throttle),
    brake: Math.max(a.value.moveDown, a.value.brake),
    steer: axis(a, 'moveLeft', 'moveRight'),
    handbrake: a.held.secondary,
    nitro: a.held.primary,
  };
}

const JOB_SOUNDS: Partial<Record<JobEvent, Parameters<ModeContext['sound']>[0]>> = {
  'near-miss': 'nearMiss',
  'combo-up': 'combo',
  cell: 'cell',
  chain: 'chain',
  power: 'power',
  'shield-block': 'shield',
  crash: 'crash',
  'traffic-crash': 'crash',
  oil: 'skid',
  jump: 'jump',
  land: 'land',
  loaded: 'checkpoint',
  gate: 'checkpoint',
  'lost-sight': 'denied',
  nitro: 'nitro',
};

export class DriveMode implements GameMode<PlayFrame, MissionOutcome> {
  private run: { state: RunState; world: StaticWorld } | null = null;
  private job: { state: JobState; world: StreetWorld } | null = null;
  private view: DriveView | null = null;
  private lastInput: CarInput = { throttle: 0, brake: 0, steer: 0, handbrake: false, nitro: false };
  private paused = false;
  private pendingBump = 0;
  private station = 0;
  /** Ticks left to show the station name in the HUD. */
  private stationShown = 0;

  constructor(
    private readonly ctx: ModeContext,
    private readonly scenario: DriveScenario = { kind: 'run' },
  ) {}

  async load(): Promise<void> {
    const tune = this.ctx.loadout.van;
    const timeScale = this.ctx.loadout.timeScale;
    if (this.scenario.kind === 'run') this.run = createRun(this.ctx.district, tune, timeScale);
    else this.job = createJob(this.scenario.id, this.ctx.district, { seed: this.ctx.seed, traffic: this.scenario.traffic, tune, timeScale });
    this.view = new DriveView(this.ctx.district, this.ctx.lights, this.frame(), this.ctx.loadout.paint);
    await this.ctx.host.renderer.compileAsync(this.view.scene, this.view.camera);
    this.ctx.music('drive');
  }

  private frame(): DriveFrame {
    if (this.run) {
      const s = this.run.state;
      return {
        car: s.car,
        target: s.checkpoints[s.next] ?? null,
        targetIsFinal: s.next === s.checkpoints.length - 1,
        targetRadius: RUN.checkpointRadius,
        traffic: [],
        chase: null,
        ghost: null,
        cells: [],
        powers: [],
        oil: [],
        ramps: [],
        shield: false,
        integrity: healthFraction(s.health),
        tick: s.ticks,
      };
    }
    const s = (this.job as { state: JobState }).state;
    const ghost = this.scenario.kind === 'job' ? this.scenario.ghost : null;
    const isGates = s.kind === 'gates';
    return {
      car: s.street.car,
      target: s.kind === 'chase' ? null : (s.points[s.stage] ?? null),
      targetIsFinal: s.stage === s.points.length - 1,
      targetRadius: isGates ? JOB_RULES.gates.gateRadius : JOB_RULES.delivery.stopRadius,
      traffic: s.street.traffic.map((d) => d.car),
      chase: s.target?.car ?? null,
      ghost: isGates && ghost ? ghostPose(ghost, s.ticks) : null,
      cells: s.street.cells,
      powers: s.street.powers,
      oil: s.street.oil,
      ramps: s.street.ramps,
      shield: s.street.active.shield > 0,
      integrity: healthFraction(s.street.health),
      tick: s.street.ticks,
    };
  }

  step(frame: PlayFrame): MissionOutcome | undefined {
    const input = carInput(frame);
    this.lastInput = input;
    if (frame.actions.pressed.swap) {
      this.station = (this.station + 1) % RADIO.length;
      this.stationShown = 150;
      this.ctx.music((RADIO[this.station] as (typeof RADIO)[number]).mood);
      this.ctx.sound('swap');
    }
    if (this.stationShown > 0) this.stationShown--;
    if (this.run) {
      const s = this.run.state;
      for (const event of stepRun(s, this.run.world, input)) {
        if (event === 'checkpoint') this.ctx.sound('checkpoint');
        else if (event === 'crash') {
          this.ctx.sound('crash');
          this.pendingBump = 1;
        } else if (event === 'nitro') this.ctx.sound('nitro');
      }
      if (s.outcome === 'delivered') return { success: true, ticks: s.ticks };
      if (s.outcome === 'timeout') return { success: false, reason: 'timeout', ticks: s.ticks };
      if (s.outcome === 'wrecked') return { success: false, reason: 'wrecked', ticks: s.ticks };
      return undefined;
    }
    const job = this.job as { state: JobState; world: StreetWorld };
    const s = job.state;
    for (const event of stepJob(s, job.world, input)) {
      const cue = JOB_SOUNDS[event];
      if (cue) this.ctx.sound(cue);
      if (event === 'crash' || event === 'traffic-crash') this.pendingBump = Math.max(this.pendingBump, 1);
      else if (event === 'land') this.pendingBump = Math.max(this.pendingBump, 0.35);
    }
    if (s.outcome === 'running') return undefined;
    if (s.outcome === 'done') {
      const ghost = s.kind === 'gates' ? finishGhost(s) : undefined;
      return { success: true, ticks: s.ticks, score: Math.round(s.street.score.points), ...(ghost ? { ghost } : {}) };
    }
    return { success: false, reason: s.outcome, ticks: s.ticks };
  }

  render(alpha: number): void {
    const view = this.view;
    if (!view) return;
    const reduced = this.ctx.settings().reducedMotion;
    if (this.pendingBump > 0) {
      view.bump(this.pendingBump, reduced);
      this.pendingBump = 0;
    }
    const frame = this.frame();
    view.update(frame, alpha, this.ctx.now(), reduced);
    this.ctx.host.fitCamera(view.camera, view.baseFov);
    this.ctx.host.render(view.scene, view.camera);
    this.updateHud(frame);
    const car = frame.car;
    const running = this.run ? this.run.state.outcome === 'running' : this.job?.state.outcome === 'running';
    this.ctx.engine.setEngine(
      running && !this.paused ? { speed: Math.abs(car.speed) / CAR.maxSpeed, throttle: this.lastInput.throttle } : null,
    );
  }

  private updateHud(frame: DriveFrame): void {
    const t = this.ctx.t;
    const speed = t('drive.speed', { kmh: Math.round(Math.abs(frame.car.speed) * 3.6) });
    const station = RADIO[this.station] as (typeof RADIO)[number];
    const kmh = this.stationShown > 0 ? `${speed} · ${t('radio.now', { name: t(`radio.${station.id}` as MessageKey) })}` : speed;
    const nitro: Meter = { label: t('drive.nitro'), value: frame.car.nitro / 100, tone: 'cool' };
    const integrity: Meter = { label: t('hud.integrity'), value: frame.integrity, tone: 'warm' };
    if (this.run) {
      const s = this.run.state;
      this.ctx.hud.update({
        title: this.ctx.title,
        objective: t('drive.objective', { n: Math.min(s.next + 1, s.checkpoints.length), total: s.checkpoints.length }),
        status: kmh,
        timeLeft: (s.limit - s.ticks) * STEP_SECONDS,
        health: integrity,
        meters: [nitro],
        hint: t('drive.hint'),
      });
      return;
    }
    const s = (this.job as { state: JobState }).state;
    const score = s.street.score;
    const scoreLine = t('job.score', { points: Math.round(score.points), combo: score.combo });
    const meters: Meter[] = [nitro];
    let objective: string;
    if (s.kind === 'delivery') {
      objective = t(s.stage === 0 ? 'job.delivery.toPickup' : 'job.delivery.toDrop');
      if (s.cargo) meters.push({ label: t('job.cargo'), value: healthFraction(s.cargo), tone: 'danger' });
    } else if (s.kind === 'chase') {
      objective = t('job.chase.objective');
      meters.push({ label: t('job.jam'), value: s.jam / s.jamTicks, tone: 'danger' });
    } else {
      objective = t('job.gates.objective', { n: Math.min(s.stage + 1, s.points.length), total: s.points.length });
    }
    const powers = (['shield', 'double', 'magnet'] as const)
      .filter((k) => s.street.active[k] > 0)
      .map((k) => t(`job.power.${k}` as MessageKey));
    this.ctx.hud.update({
      title: this.ctx.title,
      objective,
      status: [kmh, scoreLine, ...powers].join(' · '),
      timeLeft: (s.limit - s.ticks) * STEP_SECONDS,
      health: integrity,
      meters,
      hint: t('job.hint'),
    });
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    if (paused) this.ctx.engine.setEngine(null);
  }

  dispose(): void {
    this.ctx.engine.setEngine(null);
    this.view?.dispose();
    this.view = null;
  }
}

export { medalFor };
