// Menu auto-repeat for a held direction, the same for keys, d-pad and stick.
// Fires on the first frame held, then after a delay, then at an interval.

export class RepeatGate {
  private heldFor = -1;
  private nextFire = 0;

  constructor(
    private readonly initialDelay = 0.38,
    private readonly interval = 0.11,
  ) {}

  update(held: boolean, dtSeconds: number): boolean {
    if (!held) {
      this.heldFor = -1;
      return false;
    }
    if (this.heldFor < 0) {
      this.heldFor = 0;
      this.nextFire = this.initialDelay;
      return true;
    }
    this.heldFor += Math.max(0, dtSeconds);
    if (this.heldFor >= this.nextFire) {
      this.nextFire += this.interval;
      // A long hitch fires once, not a burst.
      if (this.nextFire < this.heldFor) this.nextFire = this.heldFor + this.interval;
      return true;
    }
    return false;
  }

  reset(): void {
    this.heldFor = -1;
  }
}
