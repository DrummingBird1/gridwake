import { describe, expect, it } from 'vitest';
import { earned, newlyEarned, type AchievementInput } from '../src/game/achievements';
import {
  campaignFinished,
  choose,
  CODEX,
  codexOpen,
  completeMission,
  consequences,
  currentDistrict,
  DIALOGUES,
  districtOpen,
  districtRestored,
  EMPTY_PROGRESS,
  ending,
  isUnlocked,
  MISSIONS,
  missionDistrict,
  missionMode,
  pendingDialogue,
  trust,
  type CampaignProgress,
  type DialogueId,
} from '../src/game/campaign';
import { buyUpgrade, buyVan, EMPTY_GARAGE, earn, jobReward, loadout, missionReward, nextCost, selectVan, UPGRADE_IDS, UPGRADES } from '../src/game/economy';
import { BREACH_CLEAN_SCORE, GATE_MEDALS } from '../src/game/jobs';
import { SAVE_VERSION } from '../src/save/schema';
import { parseSaveText } from '../src/save/store';

/** Play the whole campaign, answering every dialogue with the choice at `pick` (0 = most trusting). */
export function playThrough(pick: number): CampaignProgress {
  let p = EMPTY_PROGRESS;
  for (const m of MISSIONS) {
    expect(isUnlocked(p, m)).toBe(true);
    p = completeMission(p, m);
    const d = pendingDialogue(p);
    if (d) p = choose(p, d, Object.keys(DIALOGUES[d].choices)[pick] as string);
  }
  return p;
}

describe('campaign content', () => {
  it('has three districts of four missions, one per mode, in order', () => {
    expect(MISSIONS).toHaveLength(12);
    expect(MISSIONS.map(missionMode)).toEqual(Array.from({ length: 3 }, () => ['drive', 'combat', 'hack', 'defense']).flat());
    expect(MISSIONS.map(missionDistrict)).toEqual(['d1', 'd1', 'd1', 'd1', 'd2', 'd2', 'd2', 'd2', 'd3', 'd3', 'd3', 'd3']);
  });

  it('opens districts one after another and reaches the finale', () => {
    let p = EMPTY_PROGRESS;
    expect(districtOpen(p, 'd2')).toBe(false);
    for (const m of MISSIONS.slice(0, 4)) {
      p = completeMission(p, m);
      const d = pendingDialogue(p);
      if (d) p = choose(p, d, Object.keys(DIALOGUES[d].choices)[1] as string);
    }
    expect(districtRestored(p, 'd1')).toBe(true);
    expect(districtOpen(p, 'd2')).toBe(true);
    expect(currentDistrict(p)).toBe('d2');
    expect(isUnlocked(p, 'd2-arrive')).toBe(true);
    expect(isUnlocked(p, 'd2-purge')).toBe(false);
    const done = playThrough(0);
    expect(campaignFinished(done)).toBe(true);
    expect(pendingDialogue(done)).toBeNull();
  });

  it('reaches each of the three endings', () => {
    expect(ending(playThrough(0))).toBe('dawn');
    expect(ending(playThrough(1))).toBe('quiet');
    expect(ending(playThrough(2))).toBe('manual');
    expect(trust(playThrough(0))).toBe(6);
    expect(trust(playThrough(2))).toBe(-6);
  });

  it('every dialogue is reachable and follows a mission', () => {
    const p = playThrough(1);
    for (const id of Object.keys(DIALOGUES) as DialogueId[]) expect(p.choices[id]).toBeDefined();
  });

  it('opens all nine codex entries over a full campaign, none at the start', () => {
    expect(CODEX).toHaveLength(9);
    expect(CODEX.some((c) => codexOpen(EMPTY_PROGRESS, c.id))).toBe(false);
    const p = playThrough(2);
    expect(CODEX.every((c) => codexOpen(p, c.id))).toBe(true);
  });

  it('carries the grid choice into later grid missions', () => {
    const base = completeMission(EMPTY_PROGRESS, 'd2-arrive');
    expect(consequences(choose(base, 'd2-route', 'trust')).gridAssist).toBe(true);
    expect(consequences(choose(base, 'd2-route', 'manual')).gridAssist).toBe(false);
  });
});

describe('district layouts', () => {
  it('three different districts, each with an open plaza and yard and a route along its roads', async () => {
    const { buildDistrict } = await import('../src/content/district');
    const seen = new Set<string>();
    for (const key of ['d1', 'd2', 'd3'] as const) {
      const d = buildDistrict(key);
      seen.add(JSON.stringify(d.buildings.slice(0, 3)));
      const inside = (b: { minX: number; maxX: number; minY: number; maxY: number }, area: typeof b): boolean =>
        b.maxX > area.minX && b.minX < area.maxX && b.maxY > area.minY && b.minY < area.maxY;
      expect(d.buildings.some((b) => inside(b.box, d.plaza))).toBe(false);
      expect(d.buildings.some((b) => inside(b.box, d.yard))).toBe(false);
      const onRoad = (v: number): boolean => d.roadLines.includes(v);
      for (const p of [d.depot, ...d.driveRoute]) expect(onRoad(p.x) && onRoad(p.y)).toBe(true);
      const path = [d.depot, ...d.driveRoute];
      for (let i = 1; i < path.length; i++) expect(path[i]!.x === path[i - 1]!.x || path[i]!.y === path[i - 1]!.y).toBe(true);
    }
    expect(seen.size).toBe(3);
  });
});

describe('garage', () => {
  it('buys upgrades level by level, and only with enough credits', () => {
    let g = earn(EMPTY_GARAGE, 100);
    expect(buyUpgrade(g, 'plating')).toEqual({ ok: false, reason: 'credits' });
    g = earn(g, 300);
    const first = buyUpgrade(g, 'plating');
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.garage.credits).toBe(400 - UPGRADES.plating.costs[0]);
    const second = buyUpgrade(first.garage, 'plating');
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(nextCost(second.garage, 'plating')).toBeNull();
    expect(buyUpgrade(earn(second.garage, 999), 'plating')).toEqual({ ok: false, reason: 'maxed' });
  });

  it('buys and selects vans; an unowned van cannot be selected', () => {
    let g = earn(EMPTY_GARAGE, 400);
    expect(selectVan(g, 'skimmer').van).toBe('courier');
    const bought = buyVan(g, 'skimmer');
    expect(bought.ok).toBe(true);
    if (!bought.ok) return;
    g = bought.garage;
    expect(g.van).toBe('skimmer');
    expect(buyVan(g, 'skimmer')).toEqual({ ok: false, reason: 'owned' });
    expect(selectVan(g, 'courier').van).toBe('courier');
  });

  it('turns upgrades into plain loadout numbers', () => {
    const base = loadout(EMPTY_GARAGE);
    expect(base.van).toEqual({ speed: 1, acceleration: 1, grip: 1, damage: 1, nitroDrain: 1 });
    const g = { ...EMPTY_GARAGE, upgrades: { plating: 2, armour: 1, scrap: 2, cloak: 1, charges: 1, nitro: 1 } };
    const l = loadout(g);
    expect(l.van.damage).toBeCloseTo(0.6);
    expect(l.van.nitroDrain).toBeCloseTo(0.85);
    expect([l.startArmour, l.extraCharges, l.extraScrap, l.extraAlarm]).toEqual([20, 1, 8, 1]);
  });

  it('rewards missions and jobs', () => {
    expect(missionReward(true)).toBeGreaterThan(missionReward(false));
    expect(jobReward(0)).toBe(20);
    expect(jobReward(100000)).toBe(80);
  });
});

describe('achievements', () => {
  const input = (over: Partial<AchievementInput> = {}): AchievementInput => ({ campaign: EMPTY_PROGRESS, jobs: {}, arenaClears: 0, garage: EMPTY_GARAGE, ...over });

  it('starts with none', () => {
    expect(earned(input())).toEqual([]);
  });

  it('every achievement is reachable', () => {
    const ids = ['job-delivery', 'job-chase', 'job-gates', 'call-sweep', 'call-salvage', 'call-runner', 'shift-dawn', 'shift-dusk', 'breach-relay', 'breach-vault'];
    const full = input({
      campaign: playThrough(0),
      arenaClears: 1,
      jobs: Object.fromEntries(
        ids.map((id) => [
          id,
          { bestTicks: id === 'job-gates' ? GATE_MEDALS[0] * 60 : 5000, bestScore: id === 'breach-relay' ? BREACH_CLEAN_SCORE['breach-relay'] : 10, finishes: 1 },
        ]),
      ),
      garage: { credits: 0, upgrades: Object.fromEntries(UPGRADE_IDS.map((u) => [u, UPGRADES[u].costs.length])), vans: ['courier', 'ridgeback', 'skimmer'], van: 'courier', paint: 'depot' },
    });
    expect(earned(full)).toHaveLength(12);
  });

  it('announces only new ones', () => {
    const before = input();
    const after = input({ campaign: completeMission(EMPTY_PROGRESS, 'd1-arrive') });
    expect(newlyEarned(before, after)).toEqual(['first-light']);
    expect(newlyEarned(after, after)).toEqual([]);
  });
});

describe('save version 4', () => {
  it('upgrades a version 3 save with an empty garage and tutorial', async () => {
    const { default: fixture } = await import('./fixtures/save-v3.json?raw');
    const parsed = parseSaveText(fixture);
    expect(parsed.kind).toBe('ok');
    if (parsed.kind !== 'ok') return;
    expect(parsed.fileVersion).toBe(3);
    expect(parsed.data.garage).toEqual(EMPTY_GARAGE);
    expect(parsed.data.tutorial).toEqual([]);
    expect(parsed.data.campaign.completed).toHaveLength(4);
  });

  it('loads the version 4 fixture', async () => {
    expect(SAVE_VERSION).toBeGreaterThanOrEqual(4);
    const { default: fixture } = await import('./fixtures/save-v4.json?raw');
    const parsed = parseSaveText(fixture);
    expect(parsed.kind).toBe('ok');
    if (parsed.kind !== 'ok') return;
    expect(parsed.data.garage).toEqual({ credits: 140, upgrades: { plating: 1, cloak: 1 }, vans: ['courier', 'skimmer'], van: 'skimmer', paint: 'depot' });
    expect(parsed.data.tutorial).toEqual(['drive', 'combat']);
    expect(parsed.data.campaign.choices['d2-route']).toBe('trust');
  });

  it('drops unknown upgrades, unowned vans and over-levelled upgrades', () => {
    const text = JSON.stringify({
      format: 'gridwake-save',
      version: 4,
      data: { garage: { credits: -5, upgrades: { plating: 9, rocket: 1 }, vans: ['hover'], van: 'skimmer' }, tutorial: ['drive', 'flying'] },
    });
    const parsed = parseSaveText(text);
    expect(parsed.kind === 'ok' && parsed.data.garage).toEqual({ credits: 0, upgrades: { plating: 2 }, vans: ['courier'], van: 'courier', paint: 'depot' });
    expect(parsed.kind === 'ok' && parsed.data.tutorial).toEqual(['drive']);
  });
});
