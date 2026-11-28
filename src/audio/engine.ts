// Web Audio graph: master <- music (through a duck stage), sfx, ui, voice.
// The context starts on the first user gesture (browser autoplay rules).
// Music is procedural (music.ts); the car engine is a filtered oscillator.
import type { Settings } from '../game/settings';
import { CUES, type CueName } from './cues';
import { BUS_CHANNELS, busGain, DuckTracker, masterGain, VoiceLimiter, type BusChannel } from './mixer';
import { MusicPlayer, type MusicMood } from './music';

const MAX_VOICES = 16;
const RAMP = 0.03;
const DUCK_ATTACK = 0.04;
const DUCK_RELEASE = 0.35;

interface Graph {
  readonly ctx: AudioContext;
  readonly master: GainNode;
  readonly buses: Record<BusChannel, GainNode>;
  readonly musicDuck: GainNode;
}

export interface AudioDebugState {
  readonly state: AudioContextState | 'none';
  readonly master: number;
  readonly buses: Readonly<Record<BusChannel, number>>;
  readonly duck: number;
  readonly voices: number;
  readonly music: MusicMood;
  readonly engine: boolean;
}

export class AudioEngine {
  private graph: Graph | null = null;
  private settings: Settings;
  private readonly ducks = new DuckTracker();
  private readonly duckTimers = new Map<string, number>();
  private readonly voices = new VoiceLimiter<OscillatorNode>(MAX_VOICES, (osc) => {
    try {
      osc.stop();
    } catch {
      // already stopped
    }
  });
  private music: MusicPlayer | null = null;
  private wantedMood: MusicMood = 'off';
  private engine: { osc: OscillatorNode; sub: OscillatorNode; filter: BiquadFilterNode; gain: GainNode } | null = null;

  constructor(settings: Settings) {
    this.settings = settings;
  }

  /** Call from a user gesture (key, click, button). Safe to call repeatedly. */
  unlock(): void {
    if (!this.graph) {
      const Ctor = globalThis.AudioContext;
      if (typeof Ctor !== 'function') return;
      try {
        const ctx = new Ctor();
        const master = ctx.createGain();
        master.connect(ctx.destination);
        const musicDuck = ctx.createGain();
        musicDuck.connect(master);
        const buses = {} as Record<BusChannel, GainNode>;
        for (const bus of BUS_CHANNELS) {
          const node = ctx.createGain();
          node.connect(bus === 'music' ? musicDuck : master);
          buses[bus] = node;
        }
        this.graph = { ctx, master, buses, musicDuck };
        this.music = new MusicPlayer(ctx, buses.music);
        this.applySettings(this.settings, true);
        this.music.play(this.wantedMood);
      } catch {
        this.graph = null;
        return;
      }
    }
    if (this.graph.ctx.state === 'suspended') void this.graph.ctx.resume().catch(() => undefined);
  }

  applySettings(settings: Settings, immediate = false): void {
    this.settings = settings;
    const g = this.graph;
    if (!g) return;
    const now = g.ctx.currentTime;
    const set = (param: AudioParam, value: number): void => {
      param.cancelScheduledValues(now);
      if (immediate) param.setValueAtTime(value, now);
      else param.setTargetAtTime(value, now, RAMP);
    };
    set(g.master.gain, masterGain(settings));
    for (const bus of BUS_CHANNELS) set(g.buses[bus].gain, busGain(settings, bus));
  }

  play(name: CueName): void {
    const g = this.graph;
    if (!g || g.ctx.state !== 'running') return;
    const cue = CUES[name];
    const start = g.ctx.currentTime + 0.005;
    for (const layer of cue.layers) {
      const osc = g.ctx.createOscillator();
      const env = g.ctx.createGain();
      osc.type = layer.wave;
      const t0 = start + layer.delay;
      const t1 = t0 + layer.duration;
      osc.frequency.setValueAtTime(layer.from, t0);
      if (layer.to !== layer.from) osc.frequency.exponentialRampToValueAtTime(layer.to, t1);
      env.gain.setValueAtTime(0.0001, t0);
      env.gain.exponentialRampToValueAtTime(layer.gain, t0 + Math.min(0.01, layer.duration / 4));
      env.gain.exponentialRampToValueAtTime(0.0001, t1);
      osc.connect(env).connect(g.buses[cue.bus]);
      osc.onended = () => {
        this.voices.remove(osc);
        env.disconnect();
      };
      this.voices.add(osc);
      osc.start(t0);
      osc.stop(t1 + 0.02);
    }
    if ('duck' in cue && cue.duck) {
      const [depth, hold] = cue.duck;
      this.duckFor(name, depth, hold);
    }
  }

  /** Hold a duck on the music bus until release(id). */
  duck(id: string, depth: number): void {
    this.ducks.hold(id, depth);
    this.applyDuck(DUCK_ATTACK);
  }

  releaseDuck(id: string): void {
    this.ducks.release(id);
    this.applyDuck(DUCK_RELEASE);
  }

  private duckFor(id: string, depth: number, seconds: number): void {
    const previous = this.duckTimers.get(id);
    if (previous !== undefined) clearTimeout(previous);
    this.duck(id, depth);
    this.duckTimers.set(
      id,
      setTimeout(() => {
        this.duckTimers.delete(id);
        this.releaseDuck(id);
      }, seconds * 1000) as unknown as number,
    );
  }

  private applyDuck(timeConstant: number): void {
    const g = this.graph;
    if (!g) return;
    const now = g.ctx.currentTime;
    g.musicDuck.gain.cancelScheduledValues(now);
    g.musicDuck.gain.setTargetAtTime(this.ducks.multiplier, now, timeConstant);
  }

  /** Switch the music mood (crossfades). Remembered until the context starts. */
  setMusic(mood: MusicMood): void {
    this.wantedMood = mood;
    this.music?.play(mood);
  }

  /** Car engine: pitch follows speed, loudness follows throttle. null stops it. */
  setEngine(level: { speed: number; throttle: number } | null): void {
    const g = this.graph;
    if (!g) return;
    const now = g.ctx.currentTime;
    if (!level) {
      if (this.engine) {
        const e = this.engine;
        e.gain.gain.cancelScheduledValues(now);
        e.gain.gain.setTargetAtTime(0, now, 0.08);
        e.osc.stop(now + 0.5);
        e.sub.stop(now + 0.5);
        this.engine = null;
      }
      return;
    }
    if (!this.engine) {
      const osc = g.ctx.createOscillator();
      osc.type = 'sawtooth';
      const sub = g.ctx.createOscillator();
      sub.type = 'sine';
      const filter = g.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 700;
      const gain = g.ctx.createGain();
      gain.gain.value = 0;
      osc.connect(filter);
      sub.connect(filter);
      filter.connect(gain).connect(g.buses.sfx);
      osc.start();
      sub.start();
      this.engine = { osc, sub, filter, gain };
    }
    const e = this.engine;
    const speed = Math.min(1.3, Math.max(0, level.speed));
    const throttle = Math.min(1, Math.max(0, level.throttle));
    const freq = 48 + speed * 150;
    e.osc.frequency.setTargetAtTime(freq, now, 0.05);
    e.sub.frequency.setTargetAtTime(freq / 2, now, 0.05);
    e.filter.frequency.setTargetAtTime(500 + speed * 900 + throttle * 400, now, 0.05);
    e.gain.gain.setTargetAtTime(0.05 + throttle * 0.07 + speed * 0.03, now, 0.06);
  }

  debugState(): AudioDebugState {
    const g = this.graph;
    const buses = {} as Record<BusChannel, number>;
    for (const bus of BUS_CHANNELS) buses[bus] = g ? g.buses[bus].gain.value : 0;
    return {
      state: g ? g.ctx.state : 'none',
      master: g ? g.master.gain.value : 0,
      buses,
      duck: this.ducks.multiplier,
      voices: this.voices.size,
      music: this.music?.current ?? 'off',
      engine: this.engine !== null,
    };
  }

  dispose(): void {
    this.setEngine(null);
    this.music?.stop();
    this.voices.clear();
    for (const timer of this.duckTimers.values()) clearTimeout(timer);
    this.duckTimers.clear();
    this.ducks.clear();
    void this.graph?.ctx.close().catch(() => undefined);
    this.graph = null;
  }
}
