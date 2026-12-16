// Field calls as a GameMode: input (stick aim gets assistance, the mouse aims
// and sets throw distance), sounds, HUD with weapon, armour and Trace, and a
// minimap. Reports the outcome once.
import type { GameMode } from '../../core/mode';
import { STEP_SECONDS } from '../../core/loop';
import { healthFraction } from '../../game/damage';
import type { MissionOutcome } from '../../game/mission';
import type { MessageKey } from '../../i18n';
import { axis, type ModeContext, type PlayFrame } from '../../kit/context';
import { Minimap } from '../../ui/minimap';
import { createField, FIELD, stepField, traceLevel, WEAPONS, type FieldCall, type FieldEvent, type FieldInput, type FieldState, type FieldWorld } from './sim/field';
import { FieldView } from './view/field-view';

const SOUNDS: Partial<Record<FieldEvent, Parameters<ModeContext['sound']>[0]>> = {
  'runner-spent': 'checkpoint',
  'runner-reset': 'reset',
  fire: 'fire',
  scatter: 'scatter',
  hit: 'hit',
  plate: 'plate',
  reset: 'reset',
  reload: 'reload',
  reloaded: 'reloaded',
  swap: 'swap',
  empty: 'denied',
  throw: 'throw',
  boom: 'boom',
  hurt: 'hurt',
  'armour-hit': 'shield',
  dash: 'dash',
  bolt: 'bolt',
  'brute-charge': 'bruteCharge',
  pickup: 'power',
  shard: 'cell',
  wave: 'wave',
  'trace-up': 'alarm',
  reinforce: 'alarm',
  'extract-open': 'chain',
};

export class FieldMode implements GameMode<PlayFrame, MissionOutcome> {
  private state!: FieldState;
  private world!: FieldWorld;
  private view: FieldView | null = null;
  private minimap: Minimap | null = null;

  constructor(
    private readonly ctx: ModeContext,
    private readonly call: FieldCall,
  ) {}

  async load(): Promise<void> {
    const run = createField(this.call, this.ctx.district, this.ctx.seed, this.ctx.loadout);
    this.state = run.state;
    this.world = run.world;
    this.view = new FieldView(this.ctx.district, this.ctx.lights, this.state, this.ctx.consequences.threatMarkers);
    this.minimap = new Minimap(this.state.bounds, this.ctx.district.solids, this.ctx.t('field.map'));
    this.ctx.hud.setPanel(this.minimap.root);
    await this.ctx.host.renderer.compileAsync(this.view.scene, this.view.camera);
    this.ctx.music('combat');
  }

  step(frame: PlayFrame): MissionOutcome | undefined {
    const a = frame.actions;
    const stickX = axis(a, 'aimLeft', 'aimRight');
    const stickY = axis(a, 'aimDown', 'aimUp');
    const stick = Math.hypot(stickX, stickY) >= 0.2;
    let aimX = stickX;
    let aimY = stickY;
    let throwRange: number | undefined;
    if (!stick && frame.pointer.inside && frame.pointer.type === 'mouse' && this.view) {
      const p = this.view.pointerToGround(frame.pointer.x, frame.pointer.y);
      if (p) {
        aimX = p.x - this.state.x;
        aimY = p.y - this.state.y;
        throwRange = Math.hypot(aimX, aimY);
      }
    }
    const input: FieldInput = {
      moveX: axis(a, 'moveLeft', 'moveRight'),
      moveY: axis(a, 'moveDown', 'moveUp'),
      aimX,
      aimY,
      assist: stick,
      fire: a.held.primary || a.value.throttle > 0.5,
      dash: a.pressed.secondary,
      special: a.pressed.special || (a.value.brake > 0.5 && a.pressed.brake),
      reload: a.pressed.reload,
      swap: a.pressed.swap,
      ...(throwRange !== undefined ? { throwRange } : {}),
    };
    for (const event of stepField(this.state, this.world, input)) {
      const cue = SOUNDS[event];
      if (cue) this.ctx.sound(cue);
    }
    const s = this.state;
    if (s.outcome === 'done') return { success: true, ticks: s.ticks, score: s.resets * 100 + s.shards * 150 + (s.runner ? Math.max(0, Math.round((s.limit - s.ticks) / 6)) : 0) };
    if (s.outcome === 'down') return { success: false, reason: 'down', ticks: s.ticks };
    if (s.outcome === 'timeout') return { success: false, reason: 'timeout', ticks: s.ticks };
    return undefined;
  }

  render(alpha: number): void {
    const view = this.view;
    if (!view) return;
    const s = this.state;
    view.update(s, alpha, this.ctx.now(), this.ctx.settings().reducedMotion);
    this.ctx.host.fitCamera(view.camera, view.baseFov);
    this.ctx.host.render(view.scene, view.camera);
    const t = this.ctx.t;
    const marked = this.ctx.consequences.threatMarkers;
    this.minimap?.update({
      player: { x: s.x, y: s.y },
      aim: { x: s.aimX, y: s.aimY },
      enemies: s.enemies
        .filter((e) => e.poweringDown === 0)
        .map((e) => ({ x: e.x, y: e.y, kind: e.kind, shown: marked || e.seesPlayer || Math.hypot(e.x - s.x, e.y - s.y) < 10 })),
      pickups: s.pickups.filter((p) => !p.taken),
      goal: s.runner && s.runner.status !== 'reset' ? { x: s.runner.x, y: s.runner.y } : s.objective === 'salvage' && s.shards >= s.shardGoal ? s.extraction : null,
    });
    const gun = s.weapons[s.weapon];
    const weaponLine = gun.reloading > 0 ? t('field.reloading', { weapon: t(`field.weapon.${s.weapon}` as MessageKey) }) : t('field.ammo', {
      weapon: t(`field.weapon.${s.weapon}` as MessageKey),
      mag: gun.mag,
      size: WEAPONS[s.weapon].mag,
    });
    const traceText = t(`field.trace.${traceLevel(s.trace)}` as MessageKey);
    const left = s.enemies.filter((e) => e.poweringDown === 0).length + s.queue.length;
    const objective =
      s.runner
        ? t(s.runner.status === 'fleeing' ? 'field.runner.chase' : 'field.runner.reset')
        : s.objective === 'sweep'
        ? t('field.sweep.objective', { wave: s.wave + 1, waves: s.waves.length, left })
        : s.shards < s.shardGoal
          ? t('field.salvage.objective', { n: s.shards, total: s.shardGoal })
          : t('field.salvage.extract');
    this.ctx.hud.update({
      title: this.ctx.title,
      objective,
      status: [weaponLine, t('field.charges', { n: s.charges }), traceText].join(' · '),
      timeLeft: Number.isFinite(s.limit) ? (s.limit - s.ticks) * STEP_SECONDS : null,
      health: { label: t('hud.health'), value: healthFraction(s.health), tone: 'warm' },
      meters: [
        { label: t('field.armour'), value: s.armour / FIELD.armourMax, tone: 'cool' },
        { label: t('field.traceMeter'), value: s.trace / 100, tone: 'danger' },
        ...(s.runner ? [{ label: t('field.runner.breath'), value: s.runner.stamina / 100, tone: 'warm' as const }] : []),
      ],
      hint: t('field.hint'),
    });
  }

  setPaused(): void {}

  dispose(): void {
    this.ctx.hud.setPanel(null);
    this.view?.dispose();
    this.view = null;
    this.minimap = null;
  }
}
