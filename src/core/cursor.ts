// Grid cursor driven by held directions, with auto-repeat counted in ticks.
// Shared by the tactical modes (puzzle board, defense yard).
import { secondsToTicks } from './ticks';

const FIRST_REPEAT = secondsToTicks(0.3);
const REPEAT_EVERY = secondsToTicks(0.09);

export interface CursorInput {
  /** -1, 0 or 1 per axis; +y moves down the grid (rows grow downward on screen). */
  readonly dx: number;
  readonly dy: number;
}

export class GridCursor {
  private held = 0;
  private lastDx = 0;
  private lastDy = 0;

  constructor(
    public x: number,
    public y: number,
    private readonly width: number,
    private readonly height: number,
  ) {}

  /** One tick. Returns true when the cursor moved. */
  step(input: CursorInput): boolean {
    const dx = Math.sign(input.dx);
    const dy = Math.sign(input.dy);
    if (dx === 0 && dy === 0) {
      this.held = 0;
      return false;
    }
    const changed = dx !== this.lastDx || dy !== this.lastDy;
    this.lastDx = dx;
    this.lastDy = dy;
    if (changed) this.held = 0;
    const fire = this.held === 0 || (this.held >= FIRST_REPEAT && (this.held - FIRST_REPEAT) % REPEAT_EVERY === 0);
    this.held++;
    if (!fire) return false;
    return this.moveTo(this.x + dx, this.y + dy);
  }

  moveTo(x: number, y: number): boolean {
    const nx = Math.min(this.width - 1, Math.max(0, Math.round(x)));
    const ny = Math.min(this.height - 1, Math.max(0, Math.round(y)));
    const moved = nx !== this.x || ny !== this.y;
    this.x = nx;
    this.y = ny;
    return moved;
  }
}
