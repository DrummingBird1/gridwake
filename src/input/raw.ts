// Raw device state with latched press edges. Edges stay latched until
// consumeEdges(), so a press between two frames is never lost and is seen by
// exactly one simulation tick. Pure: the DOM adapter feeds it.

export interface PadSnapshot {
  readonly id: string;
  /** Button values in [0, 1] (triggers are analog). */
  readonly buttons: readonly number[];
  readonly axes: readonly number[];
}

export const BUTTON_PRESS_THRESHOLD = 0.5;

export interface RawInputView {
  isKeyDown(code: string): boolean;
  wasKeyPressed(code: string): boolean;
  buttonValue(index: number): number;
  wasButtonPressed(index: number): boolean;
  axis(index: number): number;
}

export class RawInput implements RawInputView {
  private readonly keysDown = new Set<string>();
  private readonly keysPressed = new Set<string>();
  private pad: PadSnapshot | null = null;
  private previousButtons: readonly number[] = [];
  private readonly buttonsPressed = new Set<number>();

  keyDown(code: string, repeat: boolean): void {
    if (repeat || this.keysDown.has(code)) return;
    this.keysDown.add(code);
    this.keysPressed.add(code);
  }

  keyUp(code: string): void {
    this.keysDown.delete(code);
  }

  /** Called when the window loses focus: key-up events will not arrive, so nothing may stay held. */
  releaseKeys(): void {
    this.keysDown.clear();
    this.keysPressed.clear();
  }

  /** seed: take the state without reporting presses (a pad that appears with buttons already held). */
  setPad(pad: PadSnapshot | null, seed = false): void {
    if (pad && seed) {
      this.previousButtons = pad.buttons;
    } else if (pad) {
      pad.buttons.forEach((value, index) => {
        const before = this.previousButtons[index] ?? 0;
        if (value >= BUTTON_PRESS_THRESHOLD && before < BUTTON_PRESS_THRESHOLD) this.buttonsPressed.add(index);
      });
      this.previousButtons = pad.buttons;
    } else {
      this.previousButtons = [];
    }
    this.pad = pad;
  }

  get padId(): string | null {
    return this.pad?.id ?? null;
  }

  consumeEdges(): void {
    this.keysPressed.clear();
    this.buttonsPressed.clear();
  }

  /** Consume every press except the given ones, which stay latched for the next frame. */
  consumeEdgesExcept(keys: readonly string[], buttons: readonly number[]): void {
    for (const code of [...this.keysPressed]) if (!keys.includes(code)) this.keysPressed.delete(code);
    for (const index of [...this.buttonsPressed]) if (!buttons.includes(index)) this.buttonsPressed.delete(index);
  }

  isKeyDown(code: string): boolean {
    return this.keysDown.has(code);
  }

  wasKeyPressed(code: string): boolean {
    return this.keysPressed.has(code);
  }

  buttonValue(index: number): number {
    return this.pad?.buttons[index] ?? 0;
  }

  wasButtonPressed(index: number): boolean {
    return this.buttonsPressed.has(index);
  }

  axis(index: number): number {
    return this.pad?.axes[index] ?? 0;
  }
}
