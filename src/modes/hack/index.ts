// Pipe puzzle as a GameMode. A DOM board instead of the 3D world.
import type { GameMode } from '../../core/mode';
import { STEP_SECONDS } from '../../core/loop';
import type { MissionOutcome } from '../../game/mission';
import { axis, type ModeContext, type PlayFrame } from '../../kit/context';
import { createPipes, DEFAULT_PIPES, stepPipes, type PipesState } from './sim/pipes';
import { PipeBoard } from './view/board';

export class HackMode implements GameMode<PlayFrame, MissionOutcome> {
  /** The app hides the 3D world for this mode. */
  readonly usesWorld = false;
  private state!: PipesState;
  private board: PipeBoard | null = null;

  constructor(private readonly ctx: ModeContext) {}

  async load(): Promise<void> {
    this.state = createPipes(this.ctx.seed, { ...DEFAULT_PIPES, limitSeconds: DEFAULT_PIPES.limitSeconds * this.ctx.loadout.timeScale });
    this.board = new PipeBoard(this.ctx.overlay, this.state, this.ctx.t('mission.d1-breach.title'));
    this.ctx.music('hack');
  }

  step(frame: PlayFrame): MissionOutcome | undefined {
    const a = frame.actions;
    const click = this.board?.takeClick() ?? null;
    const events = stepPipes(this.state, {
      dx: Math.sign(Math.round(axis(a, 'moveLeft', 'moveRight'))),
      // Rows grow downward on the board.
      dy: Math.sign(Math.round(axis(a, 'moveUp', 'moveDown'))),
      rotate: a.pressed.primary,
      rotateBack: a.pressed.secondary,
      ...(click ? { clickCell: click } : {}),
    });
    for (const event of events) {
      if (event === 'rotate') this.ctx.sound('rotate');
      else if (event === 'move') this.ctx.sound('navigate');
    }
    if (events.includes('solved')) return { success: true, ticks: this.state.ticks };
    if (events.includes('timeout')) return { success: false, reason: 'timeout', ticks: this.state.ticks };
    return undefined;
  }

  render(): void {
    if (!this.board) return;
    this.board.update(this.state);
    this.ctx.host.clear();
    const t = this.ctx.t;
    this.ctx.hud.update({
      title: t('mission.d1-breach.title'),
      objective: t('hack.objective'),
      status: t('hack.status', { rotations: this.state.rotations }),
      timeLeft: (this.state.limit - this.state.ticks) * STEP_SECONDS,
      health: null,
      meters: [],
      hint: t('hack.hint'),
    });
  }

  setPaused(paused: boolean): void {
    if (!this.board) return;
    this.board.root.classList.toggle('is-paused', paused);
    // A click made just before pausing must not land after resuming.
    if (paused) this.board.takeClick();
  }

  dispose(): void {
    this.board?.dispose();
    this.board = null;
  }
}
