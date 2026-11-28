// Campaign rules: three districts of four missions each (the last one is the
// finale), the dialogues that follow missions, trust, the consequences carried
// between missions, the codex and the ending. Pure.
// A choice is recorded once per dialogue, so replaying cannot farm trust.

export const DISTRICTS = ['d1', 'd2', 'd3'] as const;
export type DistrictId = (typeof DISTRICTS)[number];

export const MISSIONS = [
  'd1-arrive',
  'd1-purge',
  'd1-breach',
  'd1-hold',
  'd2-arrive',
  'd2-purge',
  'd2-breach',
  'd2-hold',
  'd3-arrive',
  'd3-purge',
  'd3-breach',
  'd3-hold',
] as const;
export type MissionId = (typeof MISSIONS)[number];

export type ModeKind = 'drive' | 'combat' | 'hack' | 'defense';
export const MODE_KINDS: readonly ModeKind[] = ['drive', 'combat', 'hack', 'defense'];

const KIND_BY_STEP: Readonly<Record<string, ModeKind>> = { arrive: 'drive', purge: 'combat', breach: 'hack', hold: 'defense' };

export function missionMode(id: MissionId): ModeKind {
  return KIND_BY_STEP[id.slice(3)] as ModeKind;
}

export function missionDistrict(id: MissionId): DistrictId {
  return id.slice(0, 2) as DistrictId;
}

export function districtMissions(district: DistrictId): readonly MissionId[] {
  return MISSIONS.filter((m) => missionDistrict(m) === district);
}

/** The last mission of the campaign. */
export const FINALE: MissionId = 'd3-hold';

/** Each choice moves trust in the city's mind by its value. */
export const DIALOGUES = {
  'd1-access': { after: 'd1-arrive', choices: { allow: 1, ask: 0, refuse: -1 } },
  'd1-memory': { after: 'd1-breach', choices: { share: 1, keep: 0, doubt: -1 } },
  'd2-route': { after: 'd2-arrive', choices: { trust: 1, limit: 0, manual: -1 } },
  'd2-ledger': { after: 'd2-breach', choices: { comfort: 1, fix: 0, blame: -1 } },
  'd3-plan': { after: 'd3-arrive', choices: { inside: 1, together: 0, cut: -1 } },
  'd3-last': { after: 'd3-breach', choices: { yours: 1, erase: 0, both: -1 } },
} as const satisfies Readonly<Record<string, { after: MissionId; choices: Readonly<Record<string, number>> }>>;

export type DialogueId = keyof typeof DIALOGUES;
export type ChoiceOf<D extends DialogueId> = keyof (typeof DIALOGUES)[D]['choices'] & string;

export interface CampaignProgress {
  readonly completed: readonly MissionId[];
  readonly choices: Readonly<Partial<Record<DialogueId, string>>>;
}

export const EMPTY_PROGRESS: CampaignProgress = { completed: [], choices: {} };

export function isMissionId(value: unknown): value is MissionId {
  return typeof value === 'string' && (MISSIONS as readonly string[]).includes(value);
}

export function isDialogueId(value: unknown): value is DialogueId {
  return typeof value === 'string' && Object.hasOwn(DIALOGUES, value);
}

export function isChoice(dialogue: DialogueId, choice: unknown): boolean {
  return typeof choice === 'string' && Object.hasOwn(DIALOGUES[dialogue].choices, choice);
}

export function isCompleted(progress: CampaignProgress, mission: MissionId): boolean {
  return progress.completed.includes(mission);
}

/** A mission opens when the one before it is done and its dialogue (if any) is answered. */
export function isUnlocked(progress: CampaignProgress, mission: MissionId): boolean {
  const index = MISSIONS.indexOf(mission);
  if (index <= 0) return true;
  const previous = MISSIONS[index - 1] as MissionId;
  return isCompleted(progress, previous) && pendingDialogue(progress) === null;
}

export function nextMission(progress: CampaignProgress): MissionId | null {
  return MISSIONS.find((m) => !isCompleted(progress, m)) ?? null;
}

export function completeMission(progress: CampaignProgress, mission: MissionId): CampaignProgress {
  if (isCompleted(progress, mission)) return progress;
  // Keep the canonical order whatever order missions were finished in.
  const completed = MISSIONS.filter((m) => m === mission || isCompleted(progress, m));
  return { ...progress, completed };
}

/** The first dialogue whose mission is done but whose choice is not made yet. */
export function pendingDialogue(progress: CampaignProgress): DialogueId | null {
  for (const id of Object.keys(DIALOGUES) as DialogueId[]) {
    if (isCompleted(progress, DIALOGUES[id].after) && progress.choices[id] === undefined) return id;
  }
  return null;
}

/** Record a choice once. A second answer to the same dialogue is ignored. */
export function choose(progress: CampaignProgress, dialogue: DialogueId, choice: string): CampaignProgress {
  if (progress.choices[dialogue] !== undefined || !isChoice(dialogue, choice)) return progress;
  return { ...progress, choices: { ...progress.choices, [dialogue]: choice } };
}

export function trust(progress: CampaignProgress): number {
  let total = 0;
  for (const id of Object.keys(DIALOGUES) as DialogueId[]) {
    const choice = progress.choices[id];
    if (choice === undefined) continue;
    const table: Readonly<Record<string, number>> = DIALOGUES[id].choices;
    total += table[choice] ?? 0;
  }
  return total;
}

export function districtRestored(progress: CampaignProgress, district: DistrictId = 'd1'): boolean {
  return districtMissions(district).every((m) => isCompleted(progress, m));
}

/** Districts open one after another: the next once the one before is restored. */
export function districtOpen(progress: CampaignProgress, district: DistrictId): boolean {
  const index = DISTRICTS.indexOf(district);
  return index <= 0 || districtRestored(progress, DISTRICTS[index - 1] as DistrictId);
}

/** The district the player is working in: the first one not yet restored, else the last. */
export function currentDistrict(progress: CampaignProgress): DistrictId {
  return DISTRICTS.find((d) => !districtRestored(progress, d)) ?? 'd3';
}

/** Fraction of a district's lights back on, 0..1. */
export function districtLights(progress: CampaignProgress, district: DistrictId): number {
  const missions = districtMissions(district);
  return missions.filter((m) => isCompleted(progress, m)).length / missions.length;
}

export function campaignFinished(progress: CampaignProgress): boolean {
  return isCompleted(progress, FINALE);
}

/** What earlier choices change in later missions. */
export interface Consequences {
  /** Granting the city's mind access to the implant shows threats on the combat HUD. */
  readonly threatMarkers: boolean;
  /** Letting the city's mind carry the Exchange grid gives later grid missions spare scrap. */
  readonly gridAssist: boolean;
}

export function consequences(progress: CampaignProgress): Consequences {
  return {
    threatMarkers: progress.choices['d1-access'] === 'allow',
    gridAssist: progress.choices['d2-route'] === 'trust',
  };
}

export type EndingId = 'dawn' | 'quiet' | 'manual';
export const ENDINGS: readonly EndingId[] = ['dawn', 'quiet', 'manual'];

/** Trust decides the ending: high keeps the city's mind beside its people, low cuts it out. */
export function ending(progress: CampaignProgress): EndingId {
  const value = trust(progress);
  if (value >= 2) return 'dawn';
  if (value <= -2) return 'manual';
  return 'quiet';
}

export type CodexId = 'aria' | 'update' | 'dockside' | 'implants' | 'helios' | 'exchange' | 'couriers' | 'summit' | 'noga';

/** Codex entries and what opens each: a dialogue answered or a district restored. */
export const CODEX: ReadonlyArray<{ readonly id: CodexId; readonly after: DialogueId | DistrictId }> = [
  { id: 'aria', after: 'd1-access' },
  { id: 'update', after: 'd1-memory' },
  { id: 'dockside', after: 'd1' },
  { id: 'implants', after: 'd2-route' },
  { id: 'helios', after: 'd2-ledger' },
  { id: 'exchange', after: 'd2' },
  { id: 'couriers', after: 'd3-plan' },
  { id: 'summit', after: 'd3-last' },
  { id: 'noga', after: 'd3' },
];

export function codexOpen(progress: CampaignProgress, id: CodexId): boolean {
  const entry = CODEX.find((c) => c.id === id);
  if (!entry) return false;
  return isDialogueId(entry.after) ? progress.choices[entry.after] !== undefined : districtRestored(progress, entry.after as DistrictId);
}

export function openCodex(progress: CampaignProgress): CodexId[] {
  return CODEX.filter((c) => codexOpen(progress, c.id)).map((c) => c.id);
}
