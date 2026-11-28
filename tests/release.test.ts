// Version 1.0 checks: every sample save loads, the newest format round-trips,
// and assist mode changes only what it says. (The license list is checked by
// `pnpm run licenses`.)
import { describe, expect, it } from 'vitest';
import { buildDistrict } from '../src/content/district';
import { ASSIST, BASE_LOADOUT, EMPTY_GARAGE, loadout, withAssist } from '../src/game/economy';
import { defaultSettings, nextTextScale, TEXT_SCALES } from '../src/game/settings';
import { createField } from '../src/modes/combat/sim/field';
import { createShift } from '../src/modes/defense/sim/grid';
import { createJob } from '../src/modes/drive/sim/jobs';
import { createRun } from '../src/modes/drive/sim/run';
import { createSession, IDLE_HACK, stepSession } from '../src/modes/hack/sim/session';
import { SAVE_VERSION } from '../src/save/schema';
import { parseSaveText } from '../src/save/store';

const SAMPLES = import.meta.glob<string>('./fixtures/save-v*.json', { query: '?raw', import: 'default', eager: true });

describe('sample saves', () => {
  const files = Object.keys(SAMPLES).map((p) => p.replace('./fixtures/', ''));
  const text = (file: string): string => SAMPLES[`./fixtures/${file}`] as string;

  it('there is one for every version up to the current one', () => {
    const versions = files.map((f) => Number(/\d+/.exec(f)?.[0])).sort((a, b) => a - b);
    expect(versions).toEqual(Array.from({ length: SAVE_VERSION }, (_, i) => i + 1));
  });

  it.each(files)('%s loads as the current format', (file) => {
    const parsed = parseSaveText(text(file));
    expect(parsed.kind).toBe('ok');
    if (parsed.kind !== 'ok') return;
    expect(parsed.data.settings.textScale).toBeGreaterThan(0);
    expect(parsed.data.garage.vans).toContain('courier');
  });

  it('a version 4 save gains the accessibility settings, off', async () => {
    const { default: text } = await import('./fixtures/save-v4.json?raw');
    const parsed = parseSaveText(text);
    expect(parsed.kind === 'ok' && parsed.data.settings).toMatchObject({ assist: false, textScale: 1, highContrast: false });
  });

  it('the version 5 sample keeps its settings', () => {
    const parsed = parseSaveText(text('save-v5.json'));
    expect(parsed.kind === 'ok' && parsed.data.settings).toMatchObject({ assist: true, textScale: 1.3, highContrast: true, reducedMotion: true });
  });

  it('an unknown text size falls back to normal', () => {
    const text = JSON.stringify({ format: 'gridwake-save', version: 5, data: { settings: { textScale: 7, assist: 'yes' } } });
    const parsed = parseSaveText(text);
    expect(parsed.kind === 'ok' && parsed.data.settings).toMatchObject({ textScale: 1, assist: false });
  });
});

describe('settings', () => {
  it('text size cycles through its steps', () => {
    expect(defaultSettings().textScale).toBe(1);
    let s = TEXT_SCALES[0] as (typeof TEXT_SCALES)[number];
    const seen = [s];
    for (let i = 0; i < TEXT_SCALES.length; i++) seen.push((s = nextTextScale(s)));
    expect(seen).toEqual([...TEXT_SCALES, TEXT_SCALES[0]]);
  });
});

describe('assist mode', () => {
  const on = withAssist(BASE_LOADOUT, true);

  it('off changes nothing', () => {
    expect(withAssist(loadout(EMPTY_GARAGE), false)).toEqual(loadout(EMPTY_GARAGE));
  });

  it('gives more time in every timed mode', () => {
    const d1 = buildDistrict();
    expect(createRun(d1, on.van, on.timeScale).state.limit).toBeCloseTo(createRun(d1).state.limit * ASSIST.time, -1);
    expect(createJob('job-delivery', d1, { seed: 1, traffic: 0, timeScale: on.timeScale }).state.limit).toBeGreaterThan(
      createJob('job-delivery', d1, { seed: 1, traffic: 0 }).state.limit,
    );
    expect(createField('call-salvage', d1, 1, on).state.limit).toBeGreaterThan(createField('call-salvage', d1, 1).state.limit);
    const plain = createSession('breach-vault', 1);
    const assisted = createSession('breach-vault', 1, on.extraAlarm, on.timeScale);
    expect(assisted.limit).toBeGreaterThan(plain.limit);
    expect(assisted.alarmMax).toBe(plain.alarmMax + 1);
    stepSession(plain, { ...IDLE_HACK, command: 0 });
    stepSession(assisted, { ...IDLE_HACK, command: 0 });
    const a = assisted.active?.puzzle.state as { limit: number };
    const b = plain.active?.puzzle.state as { limit: number };
    expect(a.limit).toBeGreaterThan(b.limit);
  });

  it('takes less damage, starts armoured and with more scrap', () => {
    expect(on.van.damage).toBeLessThan(1);
    expect(createField('call-sweep', buildDistrict(), 1, on).state.armour).toBe(ASSIST.armour);
    expect(createShift('shift-dawn', 1, on.extraScrap).scrap).toBe(createShift('shift-dawn', 1).scrap + ASSIST.scrap);
  });
});
