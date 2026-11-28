import { describe, expect, it } from 'vitest';
import { ModeHost, type GameMode } from '../src/core/mode';

class FakeMode implements GameMode<number, string> {
  steps: number[] = [];
  renders: number[] = [];
  paused: boolean[] = [];
  disposed = 0;
  loaded = false;
  private release: (() => void) | null = null;

  constructor(
    private readonly finishOn: number | null = null,
    private readonly slow = false,
  ) {}

  load(): Promise<void> {
    if (!this.slow) {
      this.loaded = true;
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.release = () => {
        this.loaded = true;
        resolve();
      };
    });
  }

  finishLoading(): void {
    this.release?.();
  }

  step(input: number): string | undefined {
    this.steps.push(input);
    return input === this.finishOn ? `done:${input}` : undefined;
  }

  render(alpha: number): void {
    this.renders.push(alpha);
  }

  setPaused(paused: boolean): void {
    this.paused.push(paused);
  }

  dispose(): void {
    this.disposed++;
  }
}

describe('ModeHost', () => {
  it('delivers a result exactly once and stops stepping', async () => {
    const results: string[] = [];
    const host = new ModeHost<number, string>((r) => results.push(r));
    const mode = new FakeMode(2);
    await host.enter(mode);
    expect(host.tick(1)).toBe(false);
    expect(host.tick(2)).toBe(true);
    expect(host.tick(3)).toBe(false);
    expect(results).toEqual(['done:2']);
    expect(mode.steps).toEqual([1, 2]);
    expect(host.state).toBe('finished');
  });

  it('does not step while paused, and forwards pause to the mode', async () => {
    const host = new ModeHost<number, string>(() => undefined);
    const mode = new FakeMode();
    await host.enter(mode);
    host.setPaused(true);
    host.tick(1);
    host.setPaused(false);
    host.tick(2);
    expect(mode.steps).toEqual([2]);
    expect(mode.paused).toEqual([true, false]);
  });

  it('disposes each mode exactly once when replaced or exited', async () => {
    const host = new ModeHost<number, string>(() => undefined);
    const a = new FakeMode();
    const b = new FakeMode();
    await host.enter(a);
    await host.enter(b);
    host.exit();
    host.exit();
    expect(a.disposed).toBe(1);
    expect(b.disposed).toBe(1);
  });

  it('disposes a mode whose load was overtaken by a newer enter', async () => {
    const host = new ModeHost<number, string>(() => undefined);
    const slow = new FakeMode(null, true);
    const fast = new FakeMode();
    const first = host.enter(slow);
    await host.enter(fast);
    slow.finishLoading();
    expect(await first).toBe(false);
    expect(slow.disposed).toBe(1);
    expect(fast.disposed).toBe(0);
    host.tick(7);
    expect(fast.steps).toEqual([7]);
    expect(slow.steps).toEqual([]);
  });

  it('renders only after loading', async () => {
    const host = new ModeHost<number, string>(() => undefined);
    const mode = new FakeMode(null, true);
    const entering = host.enter(mode);
    host.render(0.5);
    expect(mode.renders).toEqual([]);
    mode.finishLoading();
    await entering;
    host.render(0.25);
    expect(mode.renders).toEqual([0.25]);
  });
});
