// Plaza purge as a GameMode. Aim comes from the right stick, else the mouse
// over the ground, else the walking direction.
import type { GameMode } from '../../core/mode';
import { healthFraction } from '../../game/damage';
import type { MissionOutcome } from '../../game/mission';
import { axis, type ModeContext, type PlayFrame } from '../../kit/context';
import type { StaticWorld } from '../../physics/collide';
import { COMBAT, createCombat, stepCombat, type CombatInput, type CombatState } from './sim/combat';
import { CombatView } from './view/combat-view';

export class CombatMode implements GameMode<PlayFrame, MissionOutcome> {
  private state!: CombatState;
  private world!: StaticWorld;
  private view: CombatView | null = null;

  constructor(private readonly ctx: ModeContext) {}

  async load(): Promise<void> {
    const run = createCombat(this.ctx.district);
    this.state = run.state;
    this.world = run.world;
    this.view = new CombatView(this.ctx.district, this.ctx.lights, this.state, this.ctx.consequences.threatMarkers);
    await this.ctx.host.renderer.compileAsync(this.view.scene, this.view.camera);
    this.ctx.music('combat');
  }

  step(frame: PlayFrame): MissionOutcome | undefined {
    const a = frame.actions;
    const stickX = axis(a, 'aimLeft', 'aimRight');
    const stickY = axis(a, 'aimDown', 'aimUp');
    let aimX = stickX;
    let aimY = stickY;
    if (Math.hypot(stickX, stickY) < 0.2 && frame.pointer.inside && frame.pointer.type === 'mouse' && this.view) {
      const p = this.view.pointerToGround(frame.pointer.x, frame.pointer.y);
      if (p) {
        aimX = p.x - this.state.x;
        aimY = p.y - this.state.y;
      }
    }
    const input: CombatInput = {
      moveX: axis(a, 'moveLeft', 'moveRight'),
      moveY: axis(a, 'moveDown', 'moveUp'),
      aimX,
      aimY,
      fire: a.held.primary,
      dash: a.pressed.secondary,
    };
    for (const event of stepCombat(this.state, this.world, input)) {
      if (event === 'fire') this.ctx.sound('fire');
      else if (event === 'hit') this.ctx.sound('hit');
      else if (event === 'reset') this.ctx.sound('reset');
      else if (event === 'hurt') this.ctx.sound('hurt');
      else if (event === 'wave') this.ctx.sound('wave');
      else if (event === 'dash') this.ctx.sound('dash');
    }
    const s = this.state;
    if (s.outcome === 'cleared') return { success: true, ticks: s.ticks };
    if (s.outcome === 'down') return { success: false, reason: 'down', ticks: s.ticks };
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
    const total = COMBAT.waves.reduce((sum, n) => sum + n, 0);
    const active = s.drones.filter((d) => d.poweringDown === 0).length;
    this.ctx.hud.update({
      title: t('mission.d1-purge.title'),
      objective: t('combat.objective', { done: s.resets, total }),
      status: this.ctx.consequences.threatMarkers
        ? t('combat.statusMarked', { wave: s.wave + 1, waves: COMBAT.waves.length, active })
        : t('combat.status', { wave: s.wave + 1, waves: COMBAT.waves.length }),
      timeLeft: null,
      health: { label: t('hud.health'), value: healthFraction(s.health), tone: 'warm' },
      meters: [],
      hint: t('combat.hint'),
    });
  }

  setPaused(): void {}

  dispose(): void {
    this.view?.dispose();
    this.view = null;
  }
}
