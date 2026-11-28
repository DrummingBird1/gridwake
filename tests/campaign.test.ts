import { describe, expect, it } from 'vitest';
import { MOODS, notesAt, resumeTime, STEPS_PER_BAR, type MusicMood } from '../src/audio/music';
import {
  choose,
  completeMission,
  consequences,
  districtRestored,
  EMPTY_PROGRESS,
  isUnlocked,
  MISSIONS,
  nextMission,
  pendingDialogue,
  trust,
} from '../src/game/campaign';
import { createHealth, heal, isDown, takeDamage, tickHealth } from '../src/game/damage';
import { SAVE_VERSION } from '../src/save/schema';
import { parseSaveText } from '../src/save/store';
import fixtureV1 from './fixtures/save-v1.json?raw';
import fixtureV2 from './fixtures/save-v2.json?raw';

describe('campaign', () => {
  it('opens missions in order, each after the dialogue that follows the one before', () => {
    let p = EMPTY_PROGRESS;
    expect(MISSIONS.map((m) => isUnlocked(p, m))).toEqual([true, ...Array.from({ length: MISSIONS.length - 1 }, () => false)]);
    p = completeMission(p, 'd1-arrive');
    expect(pendingDialogue(p)).toBe('d1-access');
    expect(isUnlocked(p, 'd1-purge')).toBe(false);
    p = choose(p, 'd1-access', 'ask');
    expect(isUnlocked(p, 'd1-purge')).toBe(true);
    expect(nextMission(p)).toBe('d1-purge');
  });

  it('records a choice once, so replaying cannot change or farm trust', () => {
    let p = completeMission(EMPTY_PROGRESS, 'd1-arrive');
    p = choose(p, 'd1-access', 'allow');
    expect(trust(p)).toBe(1);
    p = choose(p, 'd1-access', 'refuse');
    p = choose(p, 'd1-access', 'allow');
    expect(trust(p)).toBe(1);
    expect(p.choices['d1-access']).toBe('allow');
  });

  it('ignores unknown choices', () => {
    const p = choose(EMPTY_PROGRESS, 'd1-access', 'shout');
    expect(p.choices['d1-access']).toBeUndefined();
  });

  it('counts a mission once and keeps the canonical order', () => {
    let p = completeMission(EMPTY_PROGRESS, 'd1-purge');
    p = completeMission(p, 'd1-arrive');
    p = completeMission(p, 'd1-arrive');
    expect(p.completed).toEqual(['d1-arrive', 'd1-purge']);
  });

  it('carries the access choice into the combat mission', () => {
    const base = completeMission(EMPTY_PROGRESS, 'd1-arrive');
    expect(consequences(choose(base, 'd1-access', 'allow')).threatMarkers).toBe(true);
    expect(consequences(choose(base, 'd1-access', 'ask')).threatMarkers).toBe(false);
    expect(consequences(choose(base, 'd1-access', 'refuse')).threatMarkers).toBe(false);
  });

  it('restores the district after all four missions, with trust spanning -2..2', () => {
    let p = EMPTY_PROGRESS;
    for (const m of MISSIONS.slice(0, 4)) {
      p = completeMission(p, m);
      const d = pendingDialogue(p);
      if (d) p = choose(p, d, d === 'd1-access' ? 'refuse' : 'doubt');
    }
    expect(districtRestored(p)).toBe(true);
    expect(trust(p)).toBe(-2);
    expect(nextMission(p)).toBe('d2-arrive');
  });
});

describe('save version 2', () => {
  it('upgrades a version 1 save with empty campaign progress', () => {
    const parsed = parseSaveText(fixtureV1);
    expect(parsed.kind).toBe('ok');
    if (parsed.kind !== 'ok') return;
    expect(parsed.fileVersion).toBe(1);
    expect(parsed.data.campaign).toEqual({ completed: [], choices: {} });
    expect(parsed.data.stats.arenaClears).toBe(2);
  });

  it('loads the version 2 fixture', () => {
    expect(SAVE_VERSION).toBeGreaterThanOrEqual(2);
    const parsed = parseSaveText(fixtureV2);
    expect(parsed.kind).toBe('ok');
    if (parsed.kind !== 'ok') return;
    expect(parsed.data.campaign.completed).toEqual(['d1-arrive', 'd1-purge']);
    expect(parsed.data.campaign.choices['d1-access']).toBe('allow');
  });

  it('drops unknown missions and invalid choices from a save', () => {
    const text = JSON.stringify({
      format: 'gridwake-save',
      version: 2,
      data: { campaign: { completed: ['d1-arrive', 'd9-nowhere', 7], choices: { 'd1-access': 'shout', other: 'x' } } },
    });
    const parsed = parseSaveText(text);
    expect(parsed.kind === 'ok' && parsed.data.campaign).toEqual({ completed: ['d1-arrive'], choices: {} });
  });
});

describe('damage', () => {
  it('gives brief invulnerability after a hit', () => {
    const h = createHealth(30);
    expect(takeDamage(h, 10, 3)).toBe(10);
    expect(takeDamage(h, 10, 3)).toBe(0);
    for (let i = 0; i < 3; i++) tickHealth(h);
    expect(takeDamage(h, 50, 3)).toBe(20);
    expect(isDown(h)).toBe(true);
    heal(h, 10);
    expect(h.hp).toBe(0);
  });
});

describe('music', () => {
  const moods = Object.keys(MOODS) as Array<Exclude<MusicMood, 'off'>>;

  it.each(moods)('%s is deterministic and in a sane range', (mood) => {
    for (let step = 0; step < STEPS_PER_BAR * 8; step++) {
      const notes = notesAt(mood, step);
      expect(notesAt(mood, step)).toEqual(notes);
      for (const n of notes) {
        expect(n.freq).toBeGreaterThan(20);
        expect(n.freq).toBeLessThan(12000);
        expect(n.duration).toBeGreaterThan(0);
        expect(n.gain).toBeGreaterThan(0);
        expect(n.gain).toBeLessThanOrEqual(0.25);
      }
    }
  });

  it('never schedules in the past after a stall', () => {
    expect(resumeTime(1.0, 5.0)).toBeGreaterThan(5.0);
    expect(resumeTime(6.0, 5.0)).toBe(6.0);
  });
});

describe('save version 3 and job records', () => {
  it('upgrades a version 2 save with empty job records', async () => {
    const { default: fixture } = await import('./fixtures/save-v2.json?raw');
    const parsed = parseSaveText(fixture);
    expect(parsed.kind).toBe('ok');
    if (parsed.kind !== 'ok') return;
    expect(parsed.fileVersion).toBe(2);
    expect(parsed.data.stats.jobs).toEqual({});
    expect(parsed.data.campaign.completed).toEqual(['d1-arrive', 'd1-purge']);
  });

  it('loads the version 3 fixture', async () => {
    const { default: fixture } = await import('./fixtures/save-v3.json?raw');
    const parsed = parseSaveText(fixture);
    expect(parsed.kind === 'ok' && parsed.data.stats.jobs['job-gates']).toEqual({ bestTicks: 4200, bestScore: 1800, finishes: 2 });
  });

  it('keeps the best time and score per job separately', async () => {
    const { recordJob, jobsOpen, trafficFor } = await import('../src/game/jobs');
    let r = recordJob({}, 'job-gates', 4000, 900);
    expect(r.fasterTime && r.higherScore).toBe(true);
    r = recordJob(r.records, 'job-gates', 4500, 1200);
    expect(r.fasterTime).toBe(false);
    expect(r.higherScore).toBe(true);
    expect(r.records['job-gates']).toEqual({ bestTicks: 4000, bestScore: 1200, finishes: 2 });
    expect(jobsOpen(EMPTY_PROGRESS)).toBe(false);
    expect(jobsOpen(completeMission(EMPTY_PROGRESS, 'd1-arrive'))).toBe(true);
    expect(trafficFor(EMPTY_PROGRESS)).toBeLessThan(trafficFor({ completed: [...MISSIONS], choices: {} }));
  });
});
