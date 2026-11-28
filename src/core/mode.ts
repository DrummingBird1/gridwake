// The contract every game mode follows, and the host that runs one at a time.
// A mode reports its result once; only the campaign side (the host's owner)
// applies and saves it.

export interface GameMode<TInput, TResult> {
  /** Build scenes and state. Called once, before the first step. */
  load(): Promise<void>;
  /** Advance exactly one fixed tick. Return a result to finish the mode. */
  step(input: TInput): TResult | undefined;
  /** Draw, interpolating between the previous and current tick by alpha in [0, 1). */
  render(alpha: number): void;
  setPaused(paused: boolean): void;
  /** Release everything the mode created. Called exactly once. */
  dispose(): void;
}

export type HostState = 'idle' | 'loading' | 'running' | 'finished';

export class ModeHost<TInput, TResult> {
  private mode: GameMode<TInput, TResult> | null = null;
  private generation = 0;
  private currentState: HostState = 'idle';
  private paused = false;

  constructor(private readonly onResult: (result: TResult) => void) {}

  get state(): HostState {
    return this.currentState;
  }

  get isPaused(): boolean {
    return this.paused;
  }

  /** Replace the current mode. A load that is overtaken by a newer enter() is disposed. */
  async enter(mode: GameMode<TInput, TResult>): Promise<boolean> {
    this.exit();
    const generation = ++this.generation;
    this.mode = mode;
    this.currentState = 'loading';
    this.paused = false;
    try {
      await mode.load();
    } catch (error) {
      if (generation === this.generation) {
        this.mode = null;
        this.currentState = 'idle';
      }
      mode.dispose();
      throw error;
    }
    if (generation !== this.generation) {
      mode.dispose();
      return false;
    }
    this.currentState = 'running';
    return true;
  }

  /** Run one tick. Returns true if the mode produced its result on this tick. */
  tick(input: TInput): boolean {
    const mode = this.mode;
    if (!mode || this.currentState !== 'running' || this.paused) return false;
    const result = mode.step(input);
    if (result === undefined) return false;
    this.currentState = 'finished';
    this.onResult(result);
    return true;
  }

  render(alpha: number): void {
    if (this.mode && (this.currentState === 'running' || this.currentState === 'finished')) {
      this.mode.render(alpha);
    }
  }

  setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    if (this.mode && this.currentState === 'running') this.mode.setPaused(paused);
  }

  exit(): void {
    this.generation++;
    const mode = this.mode;
    this.mode = null;
    this.paused = false;
    const wasLoading = this.currentState === 'loading';
    this.currentState = 'idle';
    // A mode still loading is disposed when its load settles (see enter()).
    if (mode && !wasLoading) mode.dispose();
  }
}
