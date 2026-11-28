// Procedural music: one 16-step bar per mood, varied by bar number. The
// pattern side is pure (and tested); the player schedules a little ahead of
// the audio clock and never tries to catch up after a stall.

export type MusicMood = 'off' | 'menu' | 'hub' | 'drive' | 'combat' | 'hack' | 'defense' | 'finale' | 'ending';

export type Voice = 'bass' | 'lead' | 'pad' | 'kick' | 'hat';

export interface NoteEvent {
  readonly voice: Voice;
  readonly freq: number;
  readonly duration: number;
  readonly gain: number;
}

type Step = number | null;

interface MoodDef {
  readonly bpm: number;
  /** Frequency of scale degree 0 in the bass octave. */
  readonly root: number;
  /** Semitone offsets of the scale. */
  readonly scale: readonly number[];
  readonly bass: readonly Step[];
  readonly lead: readonly Step[];
  /** Pad chord roots (scale degrees) per bar, cycled. */
  readonly pads: readonly number[];
  readonly kicks: readonly number[];
  readonly hats: readonly number[];
  readonly leadOctaves: number;
  readonly leadGain: number;
}

const MINOR = [0, 2, 3, 5, 7, 8, 10];
const DORIAN = [0, 2, 3, 5, 7, 9, 10];
const PENTA = [0, 3, 5, 7, 10];
const _ = null;

export const MOODS: Readonly<Record<Exclude<MusicMood, 'off'>, MoodDef>> = {
  menu: {
    bpm: 80,
    root: 55,
    scale: MINOR,
    bass: [0, _, _, _, _, _, _, _, 4, _, _, _, _, _, _, _],
    lead: [_, _, 4, _, _, _, 2, _, _, _, _, _, 6, _, _, _],
    pads: [0, 5, 3, 4],
    kicks: [],
    hats: [],
    leadOctaves: 2,
    leadGain: 0.05,
  },
  hub: {
    bpm: 92,
    root: 73.42,
    scale: DORIAN,
    bass: [0, _, _, 0, _, _, 4, _, 0, _, _, 0, _, _, 3, _],
    lead: [0, 2, 4, 2, 6, 4, 2, 4, 0, 2, 4, 2, 5, 4, 2, 1],
    pads: [0, 3, 4, 0],
    kicks: [0, 8],
    hats: [4, 12],
    leadOctaves: 2,
    leadGain: 0.035,
  },
  drive: {
    bpm: 128,
    root: 82.41,
    scale: MINOR,
    bass: [0, _, 0, _, 0, _, 0, 2, 0, _, 0, _, 4, _, 3, _],
    lead: [4, _, _, 4, _, 6, _, 4, _, 3, _, _, 2, _, 0, _],
    pads: [0, 5, 3, 6],
    kicks: [0, 4, 8, 12],
    hats: [2, 6, 10, 14],
    leadOctaves: 2,
    leadGain: 0.04,
  },
  combat: {
    bpm: 116,
    root: 65.41,
    scale: PENTA,
    bass: [0, _, _, 0, _, _, 0, _, 1, _, _, 1, _, 2, _, _],
    lead: [_, _, 3, _, _, 4, _, _, _, _, 2, _, 4, _, 1, _],
    pads: [0, 1, 0, 2],
    kicks: [0, 6, 8, 11],
    hats: [2, 4, 6, 10, 12, 14],
    leadOctaves: 2,
    leadGain: 0.035,
  },
  hack: {
    bpm: 100,
    root: 87.31,
    scale: DORIAN,
    bass: [0, _, _, _, _, _, 4, _, _, _, 0, _, _, _, _, _],
    lead: [0, 4, 2, 6, 4, 1, 5, 3, 0, 4, 2, 6, 4, 2, 1, 2],
    pads: [0, 2, 4, 3],
    kicks: [],
    hats: [4, 12],
    leadOctaves: 3,
    leadGain: 0.025,
  },
  defense: {
    bpm: 108,
    root: 49,
    scale: MINOR,
    bass: [0, _, 0, _, 0, _, 0, _, 5, _, 5, _, 4, _, 4, _],
    lead: [_, _, _, _, 4, _, 3, _, _, _, _, _, 2, _, 4, _],
    pads: [0, 5, 4, 0],
    kicks: [0, 4, 8, 12, 14],
    hats: [2, 6, 10],
    leadOctaves: 2,
    leadGain: 0.035,
  },
  // The last hold: faster and denser, the bass climbing each half bar.
  finale: {
    bpm: 136,
    root: 55,
    scale: MINOR,
    bass: [0, _, 0, 0, _, 0, 2, _, 3, _, 3, 3, _, 4, 5, _],
    lead: [4, _, 6, _, 7, _, 6, 4, _, 4, _, 3, 4, _, 2, _],
    pads: [0, 5, 6, 4],
    kicks: [0, 4, 6, 8, 12, 14],
    hats: [2, 6, 10, 14],
    leadOctaves: 2,
    leadGain: 0.04,
  },
  // The ending: slow, major-leaning dorian, no drums.
  ending: {
    bpm: 72,
    root: 65.41,
    scale: DORIAN,
    bass: [0, _, _, _, _, _, _, _, 3, _, _, _, 4, _, _, _],
    lead: [_, _, 4, _, 5, _, 6, _, _, _, 5, _, 4, _, 2, _],
    pads: [0, 3, 4, 3],
    kicks: [],
    hats: [],
    leadOctaves: 2,
    leadGain: 0.045,
  },
};

export const STEPS_PER_BAR = 16;

export function stepSeconds(mood: Exclude<MusicMood, 'off'>): number {
  return 60 / MOODS[mood].bpm / 4;
}

export function degreeToFreq(def: MoodDef, degree: number, octaves = 0): number {
  const size = def.scale.length;
  const octave = Math.floor(degree / size);
  const index = ((degree % size) + size) % size;
  const semitones = (def.scale[index] ?? 0) + 12 * (octave + octaves);
  return def.root * 2 ** (semitones / 12);
}

/** Notes to start on a given step. Pure: the same step always gives the same notes. */
export function notesAt(mood: Exclude<MusicMood, 'off'>, step: number): NoteEvent[] {
  const def = MOODS[mood];
  const s = ((step % STEPS_PER_BAR) + STEPS_PER_BAR) % STEPS_PER_BAR;
  const bar = Math.floor(step / STEPS_PER_BAR);
  const stepLength = 60 / def.bpm / 4;
  const out: NoteEvent[] = [];
  const padRoot = def.pads[bar % def.pads.length] ?? 0;
  if (s === 0) {
    for (const offset of [0, 2, 4]) {
      out.push({ voice: 'pad', freq: degreeToFreq(def, padRoot + offset, 2), duration: stepLength * 15, gain: 0.018 });
    }
  }
  const bass = def.bass[s];
  if (bass !== null && bass !== undefined) {
    out.push({ voice: 'bass', freq: degreeToFreq(def, bass + padRoot), duration: stepLength * 1.6, gain: 0.09 });
  }
  const lead = def.lead[s];
  // Every fourth bar answers with the melody shifted up a step.
  if (lead !== null && lead !== undefined) {
    const shift = bar % 4 === 3 ? 1 : 0;
    out.push({
      voice: 'lead',
      freq: degreeToFreq(def, lead + shift, def.leadOctaves),
      duration: stepLength * 1.8,
      gain: def.leadGain,
    });
  }
  if (def.kicks.includes(s)) out.push({ voice: 'kick', freq: 110, duration: 0.14, gain: 0.22 });
  if (def.hats.includes(s)) out.push({ voice: 'hat', freq: 9000, duration: 0.035, gain: 0.03 });
  return out;
}

/** Where scheduling resumes: never in the past (no burst of notes after a stall). */
export function resumeTime(next: number, now: number): number {
  return next < now ? now + 0.03 : next;
}

const LOOKAHEAD = 0.12;
const FADE = 0.7;

/** Plays one mood at a time into a destination, crossfading on change. */
export class MusicPlayer {
  private mood: MusicMood = 'off';
  private layer: { gain: GainNode; timer: number; mood: Exclude<MusicMood, 'off'> } | null = null;
  private noise: AudioBuffer | null = null;

  constructor(
    private readonly ctx: AudioContext,
    private readonly destination: AudioNode,
  ) {}

  get current(): MusicMood {
    return this.mood;
  }

  play(mood: MusicMood): void {
    if (mood === this.mood) return;
    this.mood = mood;
    const now = this.ctx.currentTime;
    const old = this.layer;
    if (old) {
      old.gain.gain.cancelScheduledValues(now);
      old.gain.gain.setValueAtTime(old.gain.gain.value, now);
      old.gain.gain.linearRampToValueAtTime(0, now + FADE);
      setTimeout(() => {
        clearInterval(old.timer);
        old.gain.disconnect();
      }, (FADE + 0.3) * 1000);
    }
    this.layer = null;
    if (mood === 'off') return;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(1, now + FADE);
    gain.connect(this.destination);
    let step = 0;
    let next = now + 0.05;
    const timer = setInterval(() => {
      next = resumeTime(next, this.ctx.currentTime);
      while (next < this.ctx.currentTime + LOOKAHEAD) {
        for (const note of notesAt(mood, step)) this.voice(gain, note, next);
        next += stepSeconds(mood);
        step++;
      }
    }, 25) as unknown as number;
    this.layer = { gain, timer, mood };
  }

  private voice(out: GainNode, note: NoteEvent, at: number): void {
    const ctx = this.ctx;
    const env = ctx.createGain();
    env.connect(out);
    const end = at + note.duration;
    if (note.voice === 'hat') {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer();
      const filter = ctx.createBiquadFilter();
      filter.type = 'highpass';
      filter.frequency.value = note.freq;
      src.connect(filter).connect(env);
      env.gain.setValueAtTime(note.gain, at);
      env.gain.exponentialRampToValueAtTime(0.0001, end);
      src.start(at);
      src.stop(end + 0.01);
      src.onended = () => env.disconnect();
      return;
    }
    const osc = ctx.createOscillator();
    if (note.voice === 'kick') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(note.freq, at);
      osc.frequency.exponentialRampToValueAtTime(42, end);
    } else {
      osc.type = note.voice === 'bass' ? 'sawtooth' : note.voice === 'pad' ? 'triangle' : 'square';
      osc.frequency.setValueAtTime(note.freq, at);
    }
    let input: AudioNode = env;
    if (note.voice === 'bass' || note.voice === 'lead') {
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(note.voice === 'bass' ? 420 : 1600, at);
      filter.frequency.exponentialRampToValueAtTime(note.voice === 'bass' ? 140 : 700, end);
      filter.connect(env);
      input = filter;
    }
    osc.connect(input);
    const attack = note.voice === 'pad' ? Math.min(0.4, note.duration / 3) : 0.008;
    env.gain.setValueAtTime(0.0001, at);
    env.gain.exponentialRampToValueAtTime(note.gain, at + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, end);
    osc.start(at);
    osc.stop(end + 0.02);
    osc.onended = () => env.disconnect();
  }

  private noiseBuffer(): AudioBuffer {
    if (!this.noise) {
      const length = Math.floor(this.ctx.sampleRate * 0.25);
      this.noise = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
      const data = this.noise.getChannelData(0);
      // Deterministic noise (a small LCG) so nothing here depends on Math.random.
      let s = 12345;
      for (let i = 0; i < length; i++) {
        s = (s * 1103515245 + 12345) >>> 0;
        data[i] = (s / 4294967296) * 2 - 1;
      }
    }
    return this.noise;
  }

  stop(): void {
    this.play('off');
  }
}
