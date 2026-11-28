// Terminal breaches as a GameMode: a DOM terminal with node commands, and the
// active node's puzzle beside it. Keys: up and down choose a node, primary
// opens it; inside a puzzle the same keys play it. Mouse clicks go through
// the view. HUD shows the alarm, the puzzle timer and a hint for the puzzle.
import type { GameMode } from '../../core/mode';
import { STEP_SECONDS } from '../../core/loop';
import type { MissionOutcome } from '../../game/mission';
import type { MessageKey } from '../../i18n';
import { axis, type ModeContext, type PlayFrame } from '../../kit/context';
import { WORM } from './sim/worm';
import { createSession, IDLE_HACK, nextNode, sessionScore, stepSession, type BreachId, type Puzzle, type SessionEvent, type SessionState } from './sim/session';
import { BreachView } from './view/breach-view';

const SOUNDS: Partial<Record<SessionEvent, Parameters<ModeContext['sound']>[0]>> = {
  open: 'confirm',
  cracked: 'cleared',
  failed: 'crash',
  mistake: 'alarm',
  denied: 'denied',
};

const PUZZLE_SOUND: Record<Puzzle['kind'], Parameters<ModeContext['sound']>[0]> = {
  route: 'rotate',
  decode: 'rotate',
  recall: 'pulse',
  crawl: 'cell',
};

export class BreachMode implements GameMode<PlayFrame, MissionOutcome> {
  /** The app hides the 3D world for this mode. */
  readonly usesWorld = false;
  private state!: SessionState;
  private view: BreachView | null = null;

  constructor(
    private readonly ctx: ModeContext,
    private readonly breach: BreachId,
  ) {}

  async load(): Promise<void> {
    this.state = createSession(this.breach, this.ctx.seed, this.ctx.loadout.extraAlarm, this.ctx.loadout.timeScale);
    this.view = new BreachView(this.ctx.overlay, this.state, this.ctx.title, this.ctx.t);
    this.ctx.music('hack');
  }

  step(frame: PlayFrame): MissionOutcome | undefined {
    const a = frame.actions;
    const clicks = this.view?.take() ?? {};
    const px = a.pressed.moveRight ? 1 : a.pressed.moveLeft ? -1 : 0;
    const py = px !== 0 ? 0 : a.pressed.moveDown ? 1 : a.pressed.moveUp ? -1 : 0;
    const events = stepSession(this.state, {
      ...IDLE_HACK,
      hx: Math.sign(Math.round(axis(a, 'moveLeft', 'moveRight'))),
      hy: Math.sign(Math.round(axis(a, 'moveUp', 'moveDown'))),
      px: clicks.px ?? px,
      py: clicks.px !== undefined ? (clicks.py ?? 0) : py,
      // A mouse click acts only through what it clicked, never as a bare confirm.
      confirm: (a.pressed.primary && clicks.mouse !== true) || clicks.confirm === true,
      back: a.pressed.secondary && clicks.mouse !== true,
      ...(clicks.clickCell ? { clickCell: clicks.clickCell } : {}),
      ...(clicks.clickNode !== undefined ? { clickNode: clicks.clickNode } : {}),
      ...(clicks.command !== undefined ? { command: clicks.command } : {}),
    });
    for (const event of events) {
      const cue = event === 'puzzle' && this.state.active ? PUZZLE_SOUND[this.state.active.puzzle.kind] : SOUNDS[event];
      if (cue) this.ctx.sound(cue);
    }
    const s = this.state;
    if (s.outcome === 'done') return { success: true, ticks: s.ticks, score: sessionScore(s) };
    if (s.outcome === 'traced') return { success: false, reason: 'traced', ticks: s.ticks };
    return undefined;
  }

  render(): void {
    const view = this.view;
    if (!view) return;
    const s = this.state;
    view.update(s);
    this.ctx.host.clear();
    const t = this.ctx.t;
    const alarm = t('breach.alarm', { alarm: s.alarm, max: s.alarmMax });
    const active = s.active;
    let objective: string;
    let status = alarm;
    let timeLeft: number | null = null;
    let hint: string;
    if (!active) {
      objective = t('breach.objective.pick', { node: Math.max(0, nextNode(s)) + 1, total: s.nodes.length });
      hint = t('breach.hint.terminal');
      timeLeft = Math.max(0, (s.limit - s.ticks) * STEP_SECONDS);
    } else {
      const p = active.puzzle;
      objective = t(`breach.objective.${p.kind}` as MessageKey);
      hint = t(`breach.hint.${p.kind}` as MessageKey);
      // Whichever runs out first: the puzzle or the session.
      timeLeft = Math.max(0, Math.min(p.state.limit - p.state.ticks, s.limit - s.ticks) * STEP_SECONDS);
      if (p.kind === 'route') status = `${alarm} · ${t('hack.status', { rotations: p.state.rotations })}`;
      else if (p.kind === 'decode' || p.kind === 'recall') status = `${alarm} · ${t('breach.mistakes', { mistakes: p.state.mistakes })}`;
      else {
        const w = p.state;
        const parts = [alarm, t('breach.crawl.packets', { collected: w.collected, goal: WORM.goal })];
        if (w.slow > 0) parts.push(t('breach.crawl.slow'));
        if (w.phase) parts.push(t('breach.crawl.phase'));
        if (w.power) parts.push(t('breach.crawl.powerUp', { kind: t(`breach.power.${w.power.kind}` as MessageKey) }));
        status = parts.join(' · ');
      }
    }
    this.ctx.hud.update({
      title: this.ctx.title,
      objective,
      status,
      timeLeft,
      health: null,
      meters: [{ label: t('breach.alarmLabel'), value: s.alarm / s.alarmMax, tone: 'danger' }],
      hint,
    });
  }

  setPaused(paused: boolean): void {
    this.view?.setPaused(paused);
  }

  dispose(): void {
    this.view?.dispose();
    this.view = null;
  }
}
