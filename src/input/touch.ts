// Registry of on-screen touch zones mapped to actions, fed by Pointer Events.
// Coordinates are normalized to the viewport (0..1, origin top-left) and are
// never mirrored for right-to-left languages. Button zones give digital
// actions; stick zones are floating analog sticks: the finger's offset from
// where it touched down gives four directional values, and an optional action
// is held past a set deflection (fire while aiming). The visible controls
// (src/ui/touch-controls.ts) only draw this state.
import type { ExtraSource } from './resolve';

export interface TouchZone<A extends string> {
  readonly id: string;
  readonly action: A;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface TouchStick<A extends string> {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly left: A;
  readonly right: A;
  readonly up: A;
  readonly down: A;
  /** Full deflection, as a fraction of the viewport height. */
  readonly radius: number;
  /** An action held while the stick is pushed at least this far (0..1). */
  readonly hold?: { readonly action: A; readonly at: number };
}

export interface StickView {
  readonly id: string;
  /** Where the finger came down (normalized), or null when not touched. */
  readonly origin: { readonly x: number; readonly y: number } | null;
  /** Deflection in -1..1 on each axis, y down. */
  readonly dx: number;
  readonly dy: number;
}

interface StickTouch {
  pointer: number;
  ox: number;
  oy: number;
  dx: number;
  dy: number;
}

export class TouchLayout<A extends string> implements ExtraSource<A> {
  private readonly zones: TouchZone<A>[] = [];
  private readonly sticks: TouchStick<A>[] = [];
  private readonly stickTouch = new Map<string, StickTouch>();
  /** Viewport width / height, so a stick's radius is round on screen. */
  private aspect = 16 / 9;
  private readonly tracked = new Set<number>();
  private readonly pointerZone = new Map<number, TouchZone<A>>();
  private readonly pressed = new Set<A>();

  register(zone: TouchZone<A>): void {
    this.unregister(zone.id);
    this.zones.push(zone);
  }

  unregister(id: string): void {
    const index = this.zones.findIndex((z) => z.id === id);
    if (index >= 0) this.zones.splice(index, 1);
    for (const [pointer, zone] of this.pointerZone) {
      if (zone.id === id) this.pointerZone.delete(pointer);
    }
  }

  registerStick(stick: TouchStick<A>): void {
    this.unregisterStick(stick.id);
    this.sticks.push(stick);
  }

  unregisterStick(id: string): void {
    const index = this.sticks.findIndex((s) => s.id === id);
    if (index >= 0) this.sticks.splice(index, 1);
    this.stickTouch.delete(id);
  }

  setAspect(aspect: number): void {
    if (Number.isFinite(aspect) && aspect > 0) this.aspect = aspect;
  }

  get stickCount(): number {
    return this.sticks.length;
  }

  /** Button zones, for drawing. */
  get buttons(): readonly TouchZone<A>[] {
    return this.zones;
  }

  /** Stick areas and their current state, for drawing. */
  stickViews(): Array<TouchStick<A> & StickView> {
    return this.sticks.map((s) => {
      const t = this.stickTouch.get(s.id);
      return { ...s, origin: t ? { x: t.ox, y: t.oy } : null, dx: t?.dx ?? 0, dy: t?.dy ?? 0 };
    });
  }

  clear(): void {
    this.zones.length = 0;
    this.sticks.length = 0;
    this.stickTouch.clear();
    this.tracked.clear();
    this.pointerZone.clear();
    this.pressed.clear();
  }

  get zoneCount(): number {
    return this.zones.length;
  }

  /** Topmost (last registered) zone under the point. */
  hit(x: number, y: number): TouchZone<A> | undefined {
    for (let i = this.zones.length - 1; i >= 0; i--) {
      const z = this.zones[i];
      if (z && x >= z.x && x < z.x + z.width && y >= z.y && y < z.y + z.height) return z;
    }
    return undefined;
  }

  pointerDown(pointerId: number, x: number, y: number): boolean {
    const zone = this.hit(x, y);
    if (!zone) {
      // Buttons sit above sticks; a stick takes a touch anywhere in its area.
      for (let i = this.sticks.length - 1; i >= 0; i--) {
        const s = this.sticks[i] as TouchStick<A>;
        if (this.stickTouch.has(s.id)) continue;
        if (x >= s.x && x < s.x + s.width && y >= s.y && y < s.y + s.height) {
          this.stickTouch.set(s.id, { pointer: pointerId, ox: x, oy: y, dx: 0, dy: 0 });
          this.tracked.add(pointerId);
          return true;
        }
      }
      return false;
    }
    this.tracked.add(pointerId);
    this.pointerZone.set(pointerId, zone);
    this.pressed.add(zone.action);
    return true;
  }

  /** Sliding a finger onto another zone switches to it; sliding off releases until it slides back. */
  pointerMove(pointerId: number, x: number, y: number): void {
    if (!this.tracked.has(pointerId)) return;
    for (const s of this.sticks) {
      const t = this.stickTouch.get(s.id);
      if (!t || t.pointer !== pointerId) continue;
      let dx = ((x - t.ox) * this.aspect) / s.radius;
      let dy = (y - t.oy) / s.radius;
      const length = Math.hypot(dx, dy);
      if (length > 1) {
        dx /= length;
        dy /= length;
      }
      t.dx = dx;
      t.dy = dy;
      return;
    }
    const zone = this.hit(x, y);
    const before = this.pointerZone.get(pointerId);
    if (!zone) {
      this.pointerZone.delete(pointerId);
      return;
    }
    if (zone !== before) {
      this.pointerZone.set(pointerId, zone);
      this.pressed.add(zone.action);
    }
  }

  /** pointerup, pointercancel and lost capture all release. */
  pointerUp(pointerId: number): void {
    this.tracked.delete(pointerId);
    this.pointerZone.delete(pointerId);
    for (const [id, t] of this.stickTouch) if (t.pointer === pointerId) this.stickTouch.delete(id);
  }

  releaseAll(): void {
    this.tracked.clear();
    this.pointerZone.clear();
    this.pressed.clear();
    this.stickTouch.clear();
  }

  isHeld(action: A): boolean {
    for (const zone of this.pointerZone.values()) if (zone.action === action) return true;
    for (const s of this.sticks) {
      const t = this.stickTouch.get(s.id);
      if (t && s.hold?.action === action && Math.hypot(t.dx, t.dy) >= s.hold.at) return true;
    }
    return false;
  }

  /** Analog strength 0..1 from the sticks (buttons count through isHeld). */
  value(action: A): number {
    let v = 0;
    for (const s of this.sticks) {
      const t = this.stickTouch.get(s.id);
      if (!t) continue;
      if (action === s.right) v = Math.max(v, t.dx);
      if (action === s.left) v = Math.max(v, -t.dx);
      if (action === s.down) v = Math.max(v, t.dy);
      if (action === s.up) v = Math.max(v, -t.dy);
    }
    return v;
  }

  wasPressed(action: A): boolean {
    return this.pressed.has(action);
  }

  consumeEdges(): void {
    this.pressed.clear();
  }
}
