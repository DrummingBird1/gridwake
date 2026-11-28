// The training yard (the M0 test arena) as a GameMode: move, dash, and pulse
// to light six beacons. Reports success when all are lit.
import type { GameMode } from '../../core/mode';
import { STEP_SECONDS } from '../../core/loop';
import type { MissionOutcome } from '../../game/mission';
import { formatDuration } from '../../i18n';
import { axis, type ModeContext, type PlayFrame } from '../../kit/context';
import { clampToUnit } from '../../input/resolve';
import { createArena, litCount, stepArena, type ArenaState } from './sim/arena-sim';
import { ArenaView } from './view/arena-view';

export class ArenaMode implements GameMode<PlayFrame, MissionOutcome> {
  private state: ArenaState = createArena();
  private view: ArenaView | null = null;
  private finished = false;

  constructor(private readonly ctx: ModeContext) {}

  async load(): Promise<void> {
    this.state = createArena();
    this.view = new ArenaView(this.state);
    await this.ctx.host.renderer.compileAsync(this.view.scene, this.view.camera);
    this.ctx.music('hub');
  }

  step(frame: PlayFrame): MissionOutcome | undefined {
    if (this.finished) return undefined;
    const a = frame.actions;
    const move = clampToUnit(axis(a, 'moveLeft', 'moveRight'), axis(a, 'moveDown', 'moveUp'));
    const events = stepArena(this.state, { moveX: move.x, moveY: move.y, pulse: a.pressed.primary, dash: a.pressed.secondary });
    for (const event of events) {
      if (event === 'pulse') this.ctx.sound('pulse');
      else if (event === 'dash') this.ctx.sound('dash');
      else if (event === 'beacon') this.ctx.sound('beacon');
      else if (event === 'cleared') this.ctx.sound('cleared');
    }
    if (events.includes('cleared')) {
      this.finished = true;
      return { success: true, ticks: this.state.tick };
    }
    return undefined;
  }

  render(alpha: number): void {
    const view = this.view;
    if (!view) return;
    this.ctx.host.fitCamera(view.camera, view.baseFov);
    view.update(this.state, alpha, this.ctx.now(), this.ctx.settings().reducedMotion);
    this.ctx.host.render(view.scene, view.camera);
    const t = this.ctx.t;
    this.ctx.hud.update({
      title: t('menu.training'),
      objective: t('hud.goal'),
      status: `${t('hud.beacons', { lit: litCount(this.state), total: this.state.beacons.length })} · ${t('hud.time', {
        time: formatDuration(this.state.tick * STEP_SECONDS),
      })}`,
      timeLeft: null,
      health: null,
      meters: [],
      hint: t('hud.controls', { move: 'W A S D', pulse: 'Space', dash: 'Shift', pause: 'Esc' }),
    });
  }

  setPaused(paused: boolean): void {
    this.ctx.host.setBloom(paused ? 0.4 : 0.9);
  }

  dispose(): void {
    this.view?.dispose();
    this.view = null;
    this.ctx.host.setBloom(0.9);
  }
}
