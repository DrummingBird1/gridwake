// Wires everything together: save, language, audio, input, renderer, menus,
// the campaign flow and the fixed-step loop. This is the campaign side: the
// only place that applies mission outcomes and writes the save.
import type { CueName } from '../audio/cues';
import { AudioEngine } from '../audio/engine';
import { buildDistrict, type District } from '../content/district';
import { FixedStepper, STEP_SECONDS } from '../core/loop';
import { ModeHost, type GameMode } from '../core/mode';
import { hashSeed } from '../core/rng';
import { ACHIEVEMENTS, earned, newlyEarned, type AchievementInput } from '../game/achievements';
import {
  campaignFinished,
  choose,
  CODEX,
  codexOpen,
  completeMission,
  consequences,
  currentDistrict,
  DIALOGUES,
  DISTRICTS,
  districtLights,
  districtMissions,
  districtOpen,
  districtRestored,
  ending,
  isCompleted,
  isUnlocked,
  MISSIONS,
  MODE_KINDS,
  missionDistrict,
  missionMode,
  nextMission,
  pendingDialogue,
  trust,
  type CodexId,
  type DialogueId,
  type DistrictId,
  type MissionId,
  type ModeKind,
} from '../game/campaign';
import {
  buyUpgrade,
  buyVan,
  earn,
  jobReward,
  loadout,
  withAssist,
  maxLevel,
  buyPaint,
  PAINT_COST,
  PAINT_IDS,
  missionReward,
  nextCost,
  selectVan,
  UPGRADE_IDS,
  upgradeLevel,
  VAN_IDS,
  VANS,
  type Purchase,
} from '../game/economy';
import {
  BREACHES,
  breachesOpen,
  callsOpen,
  DRIVE_JOBS,
  FIELD_CALLS,
  GRID_SHIFTS,
  isBreach,
  isFieldCall,
  isGridShift,
  JOBS,
  jobsOpen,
  recordJob,
  shiftsOpen,
  trafficFor,
  type JobId,
} from '../game/jobs';
import type { MissionOutcome } from '../game/mission';
import { applyArenaClear, recordArenaVisit } from '../game/progress';
import { nextTextScale, VOLUME_CHANNELS, withVolume, type Settings } from '../game/settings';
import { nextQuality, qualityProfile, resolveQuality } from '../game/quality';
import { applyScheme, type TouchScheme } from '../input/touch-layouts';
import { TouchControls } from '../ui/touch-controls';
import { REVISION } from 'three';
import { formatDuration, Translator, type MessageKey, type Params } from '../i18n';
import { MENU_ACTIONS, MENU_BINDINGS, PLAY_ACTIONS, PLAY_BINDINGS } from '../input/actions';
import { DomInput, type PadChange } from '../input/dom';
import { RepeatGate } from '../input/repeat';
import { resolveActions } from '../input/resolve';
import type { ModeContext, PlayFrame } from '../kit/context';
import { ArenaMode } from '../modes/arena';
import { CombatMode } from '../modes/combat';
import { FieldMode } from '../modes/combat/field-mode';
import { DefenseMode } from '../modes/defense';
import { ShiftMode } from '../modes/defense/shift-mode';
import { DriveMode, medalFor } from '../modes/drive';
import { JOB_RULES } from '../modes/drive/sim/jobs';
import { HackMode } from '../modes/hack';
import { BreachMode } from '../modes/hack/breach-mode';
import { RenderHost } from '../render/host';
import type { SaveData } from '../save/schema';
import { loadGhost, storeGhost } from '../save/ghosts';
import { browserStorage, SaveStore, type LoadStatus } from '../save/store';
import { buildHubMap, type MapSite } from '../ui/hub-map';
import { MenuView, type MenuItem, type Screen, type ScreenFactory } from '../ui/menu';
import { MissionHud } from '../ui/mission-hud';
import { Toasts } from '../ui/overlay';

type Phase = 'menu' | 'loading' | 'playing' | 'paused' | 'finished';
type PauseReason = 'manual' | 'focus' | 'pad';
type Run =
  | { readonly kind: 'mission'; readonly id: MissionId }
  | { readonly kind: 'job'; readonly id: JobId }
  | { readonly kind: 'training' };

const FINISH_LINGER_SECONDS = 1.4;
const MAX_FRAME_SECONDS = 0.25;
const SOLVARIS_URL = 'https://solvaris-website.pages.dev/projects/gridwake/';

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.className = className;
  return el;
}

export function startApp(root: HTMLElement): void {
  const storage = browserStorage();
  const store = new SaveStore(storage);
  const loaded = store.load();
  let save: SaveData = loaded.data;
  let loadStatus: LoadStatus = loaded.status;
  if (loaded.status === 'fresh' && globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    save = { ...save, settings: { ...save.settings, reducedMotion: true } };
  }

  const tr = new Translator(save.settings.language);
  const t = (key: MessageKey, params?: Params): string => tr.t(key, params);
  const districtCache = new Map<DistrictId, District>();
  const districtOf = (id: DistrictId): District => {
    let d = districtCache.get(id);
    if (!d) {
      d = buildDistrict(id);
      districtCache.set(id, d);
    }
    return d;
  };
  /** The district the hub map shows. */
  let hubDistrict: DistrictId = currentDistrict(save.campaign);

  // --- DOM skeleton -------------------------------------------------------
  const world = element('div', 'world');
  const modeLayer = element('div', 'mode-layer');
  const hudRoot = element('div', 'mission-hud');
  const menuRoot = element('div', 'menu-root');
  const toastRoot = element('div', 'toasts');
  const fileInput = element('input', 'visually-hidden');
  fileInput.type = 'file';
  fileInput.accept = '.json,application/json';
  fileInput.tabIndex = -1;
  root.replaceChildren(world, modeLayer, hudRoot, menuRoot, toastRoot, fileInput);

  const applyDocumentLanguage = (): void => {
    document.documentElement.lang = tr.lang;
    document.documentElement.dir = tr.dir;
    document.title = t('app.title');
    // The 3D world and the puzzle board are never mirrored.
    world.dir = 'ltr';
    modeLayer.dir = 'ltr';
  };
  applyDocumentLanguage();

  /** Text size and contrast apply to the menus, the HUD and the puzzle boards. */
  const applyDisplay = (settings: Settings): void => {
    document.documentElement.style.setProperty('--text-scale', String(settings.textScale));
    document.documentElement.classList.toggle('high-contrast', settings.highContrast);
  };
  applyDisplay(save.settings);

  /** Image quality from the setting and the device: pixel ratio and glow. */
  const applyQuality = (settings: Settings): void => {
    const dpr = globalThis.devicePixelRatio || 1;
    const quality = resolveQuality(settings.quality, {
      coarsePointer: globalThis.matchMedia?.('(pointer: coarse)').matches ?? false,
      shortSide: Math.min(globalThis.innerWidth || 1280, globalThis.innerHeight || 720),
      devicePixelRatio: dpr,
    });
    render?.setProfile(qualityProfile(quality, dpr));
  };

  const toasts = new Toasts(toastRoot);
  const audio = new AudioEngine(save.settings);
  const sound = (cue: CueName): void => audio.play(cue);
  const hud = new MissionHud(hudRoot);
  const menu = new MenuView(
    menuRoot,
    {
      navigate: () => sound('navigate'),
      confirm: () => sound('confirm'),
      back: () => sound('back'),
      toggle: () => sound('toggle'),
    },
    () => tr.dir === 'rtl',
  );

  let render: RenderHost | null = null;
  try {
    render = new RenderHost(world);
  } catch {
    render = null;
  }

  let phase: Phase = 'menu';
  let finishTimer = 0;
  let pauseReason: PauseReason = 'manual';
  let run: Run | null = null;
  let outcome: MissionOutcome | null = null;
  let attempts = 0;
  const stepper = new FixedStepper();
  /** Touch controls for the running mode (created once input exists). */
  let touchControls: TouchControls | null = null;
  let scheme: TouchScheme | null = null;
  /** Photo mode: paused, with the menu, HUD and controls hidden over the frozen frame. */
  let photoMode = false;
  let worldOnScreen = false;
  /** Show the on-screen controls on touch devices, or after the first touch. */
  const showTouch = (): void => {
    const touchFirst = (globalThis.matchMedia?.('(pointer: coarse)').matches ?? false) || input.pointerType === 'touch';
    touchControls?.show(phase === 'playing' && touchFirst ? scheme : null);
  };

  // --- Save and settings --------------------------------------------------
  const achievementInput = (data: SaveData): AchievementInput => ({
    campaign: data.campaign,
    jobs: data.stats.jobs,
    arenaClears: data.stats.arenaClears,
    garage: data.garage,
  });

  const persist = (next: SaveData): void => {
    const fresh = newlyEarned(achievementInput(save), achievementInput(next));
    save = next;
    const result = store.save(save);
    if (result === 'failed') toasts.show(t('save.writeFailed'));
    for (const id of fresh) toasts.show(t('achievement.toast', { name: t(`achievement.${id}.title` as MessageKey) }));
  };

  const updateSettings = (next: Settings): void => {
    const languageChanged = next.language !== save.settings.language;
    persist({ ...save, settings: next });
    audio.applySettings(next);
    applyDisplay(next);
    applyQuality(next);
    if (languageChanged) tr.setLanguage(next.language);
    else menu.refresh();
  };

  tr.onChange(() => {
    applyDocumentLanguage();
    menu.refresh();
  });

  const missionTitle = (id: MissionId): string => t(`mission.${id}.title`);
  const districtName = (id: DistrictId): string => t(`district.${id}` as MessageKey);

  // --- Mode host ----------------------------------------------------------
  const host = new ModeHost<PlayFrame, MissionOutcome>((result) => {
    outcome = result;
    phase = 'finished';
    finishTimer = FINISH_LINGER_SECONDS;
    sound(result.success ? 'success' : 'fail');
  });

  const blurActive = (): void => {
    const active = document.activeElement;
    if (active instanceof HTMLElement) active.blur();
  };

  const modeContext = (seed: number, where: DistrictId, title: string): ModeContext => ({
    host: render as RenderHost,
    overlay: modeLayer,
    hud,
    district: districtOf(where),
    consequences: consequences(save.campaign),
    loadout: withAssist(loadout(save.garage), save.settings.assist),
    title,
    lights: districtLights(save.campaign, where),
    seed,
    sound,
    music: (mood) => audio.setMusic(mood),
    engine: audio,
    t,
    settings: () => save.settings,
    now: () => performance.now() / 1000,
  });

  const createMode = (which: Run): GameMode<PlayFrame, MissionOutcome> & { usesWorld?: boolean } => {
    // Jobs and training happen in Dockside; missions in their own district.
    const where: DistrictId = which.kind === 'mission' ? missionDistrict(which.id) : 'd1';
    const title = which.kind === 'mission' ? missionTitle(which.id) : which.kind === 'job' ? jobTitle(which.id) : t('menu.training');
    const ctx = modeContext(hashSeed(which.kind === 'training' ? 'training' : which.id) + attempts, where, title);
    if (which.kind === 'training') return new ArenaMode(ctx);
    if (which.kind === 'job') {
      const id = which.id;
      if (isFieldCall(id)) return new FieldMode(ctx, id);
      if (isGridShift(id)) return new ShiftMode(ctx, id);
      if (isBreach(id)) return new BreachMode(ctx, id);
      return new DriveMode(ctx, {
        kind: 'job',
        id,
        traffic: trafficFor(save.campaign),
        ghost: id === 'job-gates' ? loadGhost(storage, id) : null,
      });
    }
    const id = which.id;
    // Dockside keeps its first versions; later districts use the full systems.
    const first = missionDistrict(id) === 'd1';
    switch (missionMode(id)) {
      case 'drive':
        return first ? new DriveMode(ctx) : new DriveMode(ctx, { kind: 'job', id: id as 'd2-arrive' | 'd3-arrive', traffic: trafficFor(save.campaign), ghost: null });
      case 'combat':
        return first ? new CombatMode(ctx) : new FieldMode(ctx, id as 'd2-purge' | 'd3-purge');
      case 'hack':
        return first ? new HackMode(ctx) : new BreachMode(ctx, id as 'd2-breach' | 'd3-breach');
      case 'defense':
        return first ? new DefenseMode(ctx) : new ShiftMode(ctx, id as 'd2-hold' | 'd3-hold');
    }
  };

  const start = async (which: Run): Promise<void> => {
    if (!render || (phase !== 'menu' && phase !== 'paused')) return;
    host.exit();
    phase = 'loading';
    menu.close();
    input.setContext('play');
    // A focused (now hidden) menu button must not catch game keys.
    blurActive();
    if (which.kind === 'training') persist(recordArenaVisit(save));
    run = which;
    outcome = null;
    attempts++;
    const mode = createMode(which);
    const usesWorld = mode.usesWorld !== false;
    try {
      if (!(await host.enter(mode))) return;
    } catch {
      toasts.show(t('error.webgl'));
      toMainMenu();
      return;
    }
    world.hidden = !usesWorld;
    modeLayer.hidden = usesWorld;
    worldOnScreen = usesWorld;
    const next = schemeFor(which);
    scheme = next;
    applyScheme(input.touch, next);
    hud.show(true);
    stepper.reset();
    stepper.setPaused(false);
    phase = 'playing';
    showTouch();
  };

  /** Which on-screen controls a run uses. */
  const schemeFor = (which: Run): TouchScheme => {
    const kind: ModeKind | 'arena' =
      which.kind === 'training' ? 'arena' : which.kind === 'mission' ? missionMode(which.id) : jobMode(which.id);
    return kind === 'arena' ? 'arena' : kind === 'drive' ? 'drive' : kind === 'combat' ? 'combat' : kind === 'hack' ? 'board' : 'defense';
  };

  const pause = (reason: PauseReason): void => {
    if (phase !== 'playing') return;
    phase = 'paused';
    touchControls?.show(null);
    pauseReason = reason;
    host.setPaused(true);
    stepper.setPaused(true);
    input.setContext('menu');
    menu.open(pauseScreen);
  };

  const resume = (): void => {
    if (phase !== 'paused') return;
    menu.close();
    input.setContext('play');
    blurActive();
    host.setPaused(false);
    stepper.setPaused(false);
    phase = 'playing';
    showTouch();
  };

  const leaveMode = (): void => {
    photoMode = false;
    worldOnScreen = false;
    host.exit();
    scheme = null;
    input.touch.clear();
    touchControls?.show(null);
    hud.show(false);
    world.hidden = true;
    modeLayer.hidden = true;
    modeLayer.replaceChildren();
    render?.clear();
    stepper.setPaused(true);
    phase = 'menu';
    input.setContext('menu');
  };

  const toMainMenu = (): void => {
    leaveMode();
    run = null;
    audio.setMusic('menu');
    menu.open(mainScreen);
  };

  const toHub = (): void => {
    leaveMode();
    run = null;
    audio.setMusic('hub');
    menu.open(hubScreen);
  };

  const showDistrict = (id: DistrictId): void => {
    hubDistrict = id;
    menu.open(hubScreen);
  };

  /** Mission over: apply the outcome, then show the result. */
  const finishRun = (): void => {
    const which = run;
    const result = outcome;
    leaveMode();
    if (!which || !result) {
      toMainMenu();
      return;
    }
    if (which.kind === 'training') {
      if (result.success) {
        const applied = applyArenaClear(save, result.ticks);
        persist(applied.save);
        const time = formatDuration(result.ticks * STEP_SECONDS);
        toasts.show(t('arena.cleared', { time }));
        if (applied.record) toasts.show(t('arena.record', { time }));
      }
      toMainMenu();
      return;
    }
    audio.setMusic('hub');
    if (which.kind === 'job') {
      if (result.success) {
        const recorded = recordJob(save.stats.jobs, which.id, result.ticks, result.score ?? 0);
        const credits = jobReward(result.score ?? 0);
        persist({ ...save, stats: { ...save.stats, jobs: recorded.records }, garage: earn(save.garage, credits) });
        if (recorded.fasterTime && result.ghost) storeGhost(storage, which.id, result.ghost);
        menu.open(() => jobResultScreen(which.id, result, recorded.fasterTime, recorded.higherScore, credits));
      } else {
        menu.open(() => jobResultScreen(which.id, result));
      }
      return;
    }
    if (result.success) {
      const where = missionDistrict(which.id);
      const wasRestored = districtRestored(save.campaign, where);
      const credits = missionReward(!isCompleted(save.campaign, which.id));
      persist({ ...save, campaign: completeMission(save.campaign, which.id), garage: earn(save.garage, credits) });
      const nowRestored = !wasRestored && districtRestored(save.campaign, where) ? where : null;
      menu.open(() => successScreen(which.id, result.ticks, nowRestored, credits));
    } else {
      menu.open(() => failureScreen(which.id, result));
    }
  };

  /** After a result: a pending dialogue first, then the restored district, then the hub. */
  const afterMission = (restored: DistrictId | null): void => {
    const dialogue = pendingDialogue(save.campaign);
    if (dialogue) menu.open(() => dialogueScreen(dialogue, restored));
    else if (restored) menu.open(() => restoredScreen(restored));
    else toHub();
  };

  // --- Screens ------------------------------------------------------------
  const onOff = (value: boolean): string => (value ? t('settings.on') : t('settings.off'));

  const mainScreen: ScreenFactory = () => ({
    id: 'main',
    title: t('app.title'),
    subtitle: t('app.tagline'),
    items: [
      { kind: 'button', label: t('menu.campaign'), activate: toHub },
      { kind: 'button', label: t('menu.training'), activate: () => void start({ kind: 'training' }) },
      { kind: 'button', label: t('menu.howTo'), activate: () => menu.push(howToScreen) },
      { kind: 'button', label: t('menu.settings'), activate: () => menu.push(settingsScreen) },
      { kind: 'button', label: t('menu.save'), activate: () => menu.push(saveScreen) },
      { kind: 'button', label: t('menu.licenses'), activate: () => menu.push(licensesScreen) },
      { kind: 'button', label: t('menu.about'), activate: () => menu.push(aboutScreen) },
      {
        kind: 'button',
        label: t('menu.otherLanguage'),
        hint: t('menu.otherLanguageHint'),
        activate: () => updateSettings({ ...save.settings, language: tr.lang === 'he' ? 'en' : 'he' }),
      },
    ],
    notes: [render ? t('menu.navHint') : t('error.webgl'), t('app.aiNote')],
  });

  const trustLevel = (): string => {
    const value = trust(save.campaign);
    return t(value > 0 ? 'hub.trust.high' : value < 0 ? 'hub.trust.low' : 'hub.trust.mid');
  };

  const siteState = (id: MissionId): MapSite['state'] => {
    if (isCompleted(save.campaign, id)) return 'done';
    if (!isUnlocked(save.campaign, id)) return 'locked';
    return nextMission(save.campaign) === id ? 'next' : 'open';
  };

  const hubScreen: ScreenFactory = () => {
    const d = hubDistrict;
    const map = districtOf(d);
    const missions = districtMissions(d);
    const sites: MapSite[] = missions.map((id) => ({ mission: id, number: MISSIONS.indexOf(id) + 1, state: siteState(id), label: missionTitle(id) }));
    const items: MenuItem[] = sites.map((site) => ({
      kind: 'button',
      label:
        site.state === 'done'
          ? t('hub.done', { name: site.label })
          : site.state === 'locked'
            ? t('hub.locked', { name: site.label })
            : site.state === 'next'
              ? t('hub.next', { name: site.label })
              : site.label,
      disabled: site.state === 'locked',
      activate: () => menu.push(() => briefingScreen(site.mission)),
    }));
    const index = DISTRICTS.indexOf(d);
    const nextDistrict = DISTRICTS[index + 1];
    const previousDistrict = DISTRICTS[index - 1];
    if (nextDistrict) {
      const open = districtOpen(save.campaign, nextDistrict);
      items.push({
        kind: 'button',
        label: open ? t('hub.toDistrict', { name: districtName(nextDistrict) }) : t('hub.districtLocked', { name: districtName(nextDistrict) }),
        disabled: !open,
        activate: () => showDistrict(nextDistrict),
      });
    }
    if (previousDistrict) {
      items.push({ kind: 'button', label: t('hub.toDistrict', { name: districtName(previousDistrict) }), activate: () => showDistrict(previousDistrict) });
    }
    const open = jobsOpen(save.campaign);
    items.push({
      kind: 'button',
      label: open ? t('hub.jobs') : t('hub.jobsLocked'),
      disabled: !open,
      activate: () => menu.push(jobsScreen),
    });
    const calls = callsOpen(save.campaign);
    items.push({
      kind: 'button',
      label: calls ? t('hub.calls') : t('hub.callsLocked'),
      disabled: !calls,
      activate: () => menu.push(callsScreen),
    });
    const shifts = shiftsOpen(save.campaign);
    items.push({
      kind: 'button',
      label: shifts ? t('hub.shifts') : t('hub.shiftsLocked'),
      disabled: !shifts,
      activate: () => menu.push(shiftsScreen),
    });
    const breaches = breachesOpen(save.campaign);
    items.push({
      kind: 'button',
      label: breaches ? t('hub.breaches') : t('hub.breachesLocked'),
      disabled: !breaches,
      activate: () => menu.push(breachesScreen),
    });
    items.push({ kind: 'button', label: t('hub.garage'), activate: () => menu.push(garageScreen) });
    items.push({ kind: 'button', label: t('hub.codex'), activate: () => menu.push(codexScreen) });
    items.push({ kind: 'button', label: t('hub.achievements'), activate: () => menu.push(achievementsScreen) });
    items.push({ kind: 'button', label: t('hub.records'), activate: () => menu.push(recordsScreen) });
    if (campaignFinished(save.campaign)) items.push({ kind: 'button', label: t('hub.ending'), activate: () => menu.push(endingScreen) });
    items.push({ kind: 'button', label: t('hub.mainMenu'), activate: toMainMenu });
    const restored = districtRestored(save.campaign, d);
    const done = missions.filter((m) => isCompleted(save.campaign, m)).length;
    return {
      id: 'hub',
      title: districtName(d),
      subtitle: [
        t('hub.lights', { done, total: missions.length }),
        t('hub.trust', { level: trustLevel() }),
        t('hub.credits', { credits: save.garage.credits }),
      ].join(' · '),
      art: () => buildHubMap(map, districtLights(save.campaign, d), sites, districtName(d)),
      items,
      notes: [restored ? t('hub.restoredDistrict', { name: districtName(d) }) : t('hub.hint')],
      back: toMainMenu,
    };
  };

  /** The mode kind a job plays as, for its how-to-play card. */
  const jobMode = (id: JobId): ModeKind => (isFieldCall(id) ? 'combat' : isGridShift(id) ? 'defense' : isBreach(id) ? 'hack' : 'drive');

  /** The first time a mode kind is played, its briefing carries a how-to-play card. */
  const withTutorial = (kind: ModeKind, body: string[]): { body: string[]; seen: () => void } => {
    if (save.tutorial.includes(kind)) return { body, seen: () => {} };
    return {
      body: [...body, t('tutorial.first'), t(`tutorial.${kind}` as MessageKey)],
      seen: () => persist({ ...save, tutorial: MODE_KINDS.filter((k) => k === kind || save.tutorial.includes(k)) }),
    };
  };

  const briefingScreen = (id: MissionId): Screen => {
    const card = withTutorial(missionMode(id), [t(`mission.${id}.brief`)]);
    return {
      id: 'briefing',
      eyebrow: districtName(missionDistrict(id)),
      title: missionTitle(id),
      body: card.body,
      items: [
        {
          kind: 'button',
          label: t('briefing.start'),
          activate: () => {
            card.seen();
            void start({ kind: 'mission', id });
          },
        },
        { kind: 'button', label: t('common.back'), activate: () => menu.pop() },
      ],
      back: () => menu.pop(),
    };
  };

  const jobTitle = (id: JobId): string => t(`job.${id}.title`);
  const clock = (ticks: number): string => formatDuration(ticks * STEP_SECONDS);
  const medalName = (medal: number): string => t(`jobs.medal.${medal}` as MessageKey);

  const boardItems = (ids: readonly JobId[]): MenuItem[] => [
    ...ids.map((id): MenuItem => {
      const record = save.stats.jobs[id];
      return {
        kind: 'button',
        label:
          record && record.finishes > 0
            ? t('jobs.best', { name: jobTitle(id), time: clock(record.bestTicks), points: record.bestScore })
            : jobTitle(id),
        activate: () => menu.push(() => jobBriefingScreen(id)),
      };
    }),
    { kind: 'button', label: t('common.back'), activate: () => menu.pop() },
  ];

  const shiftsScreen: ScreenFactory = () => ({
    id: 'shifts',
    title: t('shifts.title'),
    items: boardItems(GRID_SHIFTS),
    notes: [t('shifts.hint')],
    back: () => menu.pop(),
  });

  const breachesScreen: ScreenFactory = () => ({
    id: 'breaches',
    title: t('breaches.title'),
    items: boardItems(BREACHES),
    notes: [t('breaches.hint')],
    back: () => menu.pop(),
  });

  const callsScreen: ScreenFactory = () => ({
    id: 'calls',
    title: t('calls.title'),
    items: boardItems(FIELD_CALLS),
    notes: [t('calls.hint')],
    back: () => menu.pop(),
  });

  const jobsScreen: ScreenFactory = () => ({
    id: 'jobs',
    title: t('jobs.title'),
    items: [
      ...DRIVE_JOBS.map((id): MenuItem => {
        const record = save.stats.jobs[id];
        return {
          kind: 'button',
          label:
            record && record.finishes > 0
              ? t('jobs.best', { name: jobTitle(id), time: clock(record.bestTicks), points: record.bestScore })
              : jobTitle(id),
          activate: () => menu.push(() => jobBriefingScreen(id)),
        };
      }),
      { kind: 'button', label: t('common.back'), activate: () => menu.pop() },
    ],
    notes: [t('jobs.hint')],
    back: () => menu.pop(),
  });

  const jobBriefingScreen = (id: JobId): Screen => {
    const card = withTutorial(jobMode(id), [t(`job.${id}.brief`)]);
    const body = card.body;
    if (id === 'job-gates') {
      const [gold, silver, bronze] = JOB_RULES.gates.medals;
      body.push(t('jobs.medalTimes', { gold: clock(gold * 60), silver: clock(silver * 60), bronze: clock(bronze * 60) }));
    }
    return {
      id: 'job-briefing',
      title: jobTitle(id),
      body,
      items: [
        {
          kind: 'button',
          label: t('briefing.start'),
          activate: () => {
            card.seen();
            void start({ kind: 'job', id });
          },
        },
        { kind: 'button', label: t('common.back'), activate: () => menu.pop() },
      ],
      back: () => menu.pop(),
    };
  };

  /** Back to the board the job came from. */
  const toBoard = (id: JobId): void => {
    toHub();
    menu.push(isFieldCall(id) ? callsScreen : isGridShift(id) ? shiftsScreen : isBreach(id) ? breachesScreen : jobsScreen);
  };

  const jobResultScreen = (id: JobId, result: MissionOutcome, fasterTime = false, higherScore = false, credits = 0): Screen => {
    const body: string[] = [];
    if (result.success) {
      body.push(t('result.time', { time: clock(result.ticks) }), t('result.score', { points: result.score ?? 0 }));
      if (id === 'job-gates') {
        const medal = medalFor(result.ticks / 60);
        if (medal > 0) body.push(t('jobs.medalLine', { medal: medalName(medal) }));
      }
      if (fasterTime) body.push(t('result.newTime'));
      if (higherScore) body.push(t('result.newScore'));
      if (credits > 0) body.push(t('result.credits', { credits }));
    } else {
      body.push(t(`result.fail.${result.reason}`));
    }
    return {
      id: 'result',
      eyebrow: jobTitle(id),
      title: t(result.success ? 'result.success' : 'result.fail'),
      body,
      items: [
        { kind: 'button', label: t('result.retry'), activate: () => void start({ kind: 'job', id }) },
        { kind: 'button', label: t('jobs.back'), activate: () => toBoard(id) },
      ],
      back: () => toBoard(id),
    };
  };

  const successScreen = (id: MissionId, ticks: number, restored: DistrictId | null, credits: number): Screen => ({
    id: 'result',
    eyebrow: missionTitle(id),
    title: t('result.success'),
    body: [t('result.time', { time: formatDuration(ticks * STEP_SECONDS) }), t('result.credits', { credits })],
    items: [{ kind: 'button', label: t('result.continue'), activate: () => afterMission(restored) }],
  });

  const failureScreen = (id: MissionId, result: MissionOutcome): Screen => ({
    id: 'result',
    eyebrow: missionTitle(id),
    title: t('result.fail'),
    body: result.success ? [] : [t(`result.fail.${result.reason}`)],
    items: [
      { kind: 'button', label: t('result.retry'), activate: () => void start({ kind: 'mission', id }) },
      { kind: 'button', label: t('result.toHub'), activate: toHub },
    ],
    back: toHub,
  });

  const dialogueScreen = (id: DialogueId, restoredAfter: DistrictId | null): Screen => {
    const choices = Object.keys(DIALOGUES[id].choices);
    const place = districtName(missionDistrict(DIALOGUES[id].after));
    return {
      id: 'dialogue',
      eyebrow: t('dialogue.speaker'),
      title: place,
      body: [t(`dialogue.${id}.line1` as MessageKey), t(`dialogue.${id}.line2` as MessageKey)],
      items: choices.map((choice) => ({
        kind: 'button',
        label: t(`dialogue.${id}.${choice}` as MessageKey),
        activate: () => {
          persist({ ...save, campaign: choose(save.campaign, id, choice) });
          menu.open(() => ({
            id: 'dialogue-reply',
            eyebrow: t('dialogue.speaker'),
            title: place,
            body: [t(`dialogue.${id}.reply.${choice}` as MessageKey)],
            items: [{ kind: 'button', label: t('result.continue'), activate: () => afterMission(restoredAfter) }],
          }));
        },
      })),
    };
  };

  const restoredScreen = (d: DistrictId): Screen => {
    const key = d === 'd1' ? 'restored' : `restored.${d}`;
    const next = DISTRICTS[DISTRICTS.indexOf(d) + 1];
    return {
      id: 'restored',
      title: t((d === 'd1' ? 'restored.title' : `restored.${d}.title`) as MessageKey),
      art: () => buildHubMap(districtOf(d), 1, [], districtName(d)),
      body: [t(`${key}.text` as MessageKey), t(`${key}.fragment` as MessageKey)],
      items: [
        {
          kind: 'button',
          label: t('result.continue'),
          activate: () => {
            if (campaignFinished(save.campaign) && d === 'd3') {
              leaveMode();
              menu.open(endingScreen);
            } else {
              leaveMode();
              run = null;
              audio.setMusic('hub');
              showDistrict(next ?? d);
            }
          },
        },
      ],
    };
  };

  const endingScreen: ScreenFactory = () => {
    const e = ending(save.campaign);
    audio.setMusic('ending');
    return {
      id: 'ending',
      eyebrow: t('ending.eyebrow'),
      title: t(`ending.${e}.title` as MessageKey),
      body: [t(`ending.${e}.line1` as MessageKey), t(`ending.${e}.line2` as MessageKey), t(`ending.${e}.line3` as MessageKey)],
      items: [{ kind: 'button', label: t('ending.continue'), activate: () => menu.open(creditsScreen) }],
    };
  };

  const creditsScreen: ScreenFactory = () => ({
    id: 'credits',
    title: t('credits.title'),
    subtitle: t('app.tagline'),
    body: [t('credits.line1'), t('credits.line2'), t('app.aiNote')],
    items: [
      { kind: 'button', label: t('credits.toHub'), activate: toHub },
      { kind: 'button', label: t('hub.mainMenu'), activate: toMainMenu },
    ],
    back: toHub,
  });

  const purchase = (result: Purchase): void => {
    if (!result.ok) {
      toasts.show(t(`garage.denied.${result.reason}` as MessageKey));
      return;
    }
    sound('confirm');
    persist({ ...save, garage: result.garage });
    menu.refresh();
  };

  const garageScreen: ScreenFactory = () => {
    const g = save.garage;
    const vans: MenuItem[] = VAN_IDS.map((v) => {
      const owned = g.vans.includes(v);
      const name = t(`garage.van.${v}.name` as MessageKey);
      return {
        kind: 'button',
        label: owned
          ? t(g.van === v ? 'garage.vanSelected' : 'garage.vanOwned', { name })
          : t('garage.vanBuy', { name, cost: VANS[v].cost }),
        hint: t(`garage.van.${v}.desc` as MessageKey),
        activate: () => purchase(owned ? { ok: true, garage: selectVan(save.garage, v) } : buyVan(save.garage, v)),
      };
    });
    const upgrades: MenuItem[] = UPGRADE_IDS.map((u) => {
      const cost = nextCost(g, u);
      const params = { name: t(`garage.upgrade.${u}.name` as MessageKey), level: upgradeLevel(g, u), max: maxLevel(u) };
      return {
        kind: 'button',
        label: cost === null ? t('garage.upgradeMax', params) : t('garage.upgradeBuy', { ...params, cost }),
        hint: t(`garage.upgrade.${u}.desc` as MessageKey),
        disabled: cost === null,
        activate: () => purchase(buyUpgrade(save.garage, u)),
      };
    });
    const paints: MenuItem[] = PAINT_IDS.map((p) => {
      const name = t(`garage.paint.${p}` as MessageKey);
      return {
        kind: 'button',
        label: g.paint === p ? t('garage.paintCurrent', { name }) : t('garage.paintBuy', { name, cost: PAINT_COST }),
        disabled: g.paint === p,
        activate: () => purchase(buyPaint(save.garage, p)),
      };
    });
    return {
      id: 'garage',
      title: t('garage.title'),
      subtitle: t('garage.credits', { credits: g.credits }),
      items: [...vans, ...upgrades, ...paints, { kind: 'button', label: t('common.back'), activate: () => menu.pop() }],
      notes: [t('garage.hint')],
      back: () => menu.pop(),
    };
  };

  const codexEntryScreen = (id: CodexId): Screen => ({
    id: 'codex-entry',
    eyebrow: t('codex.title'),
    title: t(`codex.${id}.title` as MessageKey),
    body: [t(`codex.${id}.body` as MessageKey)],
    items: [{ kind: 'button', label: t('common.back'), activate: () => menu.pop() }],
    back: () => menu.pop(),
  });

  const codexScreen: ScreenFactory = () => {
    const opened = CODEX.filter((c) => codexOpen(save.campaign, c.id)).length;
    return {
      id: 'codex',
      title: t('codex.title'),
      subtitle: t('codex.count', { open: opened, total: CODEX.length }),
      items: [
        ...CODEX.map((c): MenuItem => {
          const open = codexOpen(save.campaign, c.id);
          return {
            kind: 'button',
            label: open ? t(`codex.${c.id}.title` as MessageKey) : t('codex.locked'),
            disabled: !open,
            activate: () => menu.push(() => codexEntryScreen(c.id)),
          };
        }),
        { kind: 'button', label: t('common.back'), activate: () => menu.pop() },
      ],
      notes: [t('codex.hint')],
      back: () => menu.pop(),
    };
  };

  const achievementsScreen: ScreenFactory = () => {
    const have = new Set(earned(achievementInput(save)));
    return {
      id: 'achievements',
      title: t('achievements.title'),
      subtitle: t('achievements.count', { earned: have.size, total: ACHIEVEMENTS.length }),
      body: ACHIEVEMENTS.map((id) =>
        t(have.has(id) ? 'achievements.line.earned' : 'achievements.line.locked', {
          name: t(`achievement.${id}.title` as MessageKey),
          desc: t(`achievement.${id}.desc` as MessageKey),
        }),
      ),
      items: [{ kind: 'button', label: t('common.back'), activate: () => menu.pop() }],
      back: () => menu.pop(),
    };
  };

  const recordsScreen: ScreenFactory = () => {
    const lines = JOBS.map((id) => {
      const r = save.stats.jobs[id];
      return r && r.finishes > 0
        ? t('records.job', { name: jobTitle(id), time: clock(r.bestTicks), points: r.bestScore, finishes: r.finishes })
        : t('records.none', { name: jobTitle(id) });
    });
    const best = save.stats.arenaBestTicks;
    lines.push(best > 0 ? t('records.arena', { time: clock(best) }) : t('records.arenaNone'));
    return {
      id: 'records',
      title: t('records.title'),
      body: lines,
      items: [{ kind: 'button', label: t('common.back'), activate: () => menu.pop() }],
      notes: [t('records.hint')],
      back: () => menu.pop(),
    };
  };

  const licensesScreen: ScreenFactory = () => ({
    id: 'licenses',
    title: t('licenses.title'),
    body: [t('licenses.original'), t('licenses.three', { version: `0.${REVISION}.0` }), t('licenses.file')],
    items: [{ kind: 'button', label: t('common.back'), activate: () => menu.pop() }],
    back: () => menu.pop(),
  });

  const aboutScreen: ScreenFactory = () => ({
    id: 'about',
    title: t('about.title'),
    body: [t('about.saved'), t('about.sent'), t('about.delete')],
    items: [
      { kind: 'link', label: t('about.bySolvaris'), href: SOLVARIS_URL },
      { kind: 'button', label: t('common.back'), activate: () => menu.pop() },
    ],
    back: () => menu.pop(),
  });

  const howToScreen: ScreenFactory = () => ({
    id: 'howto',
    title: t('howto.title'),
    items: [
      {
        kind: 'button',
        label: t('howto.kind.touch'),
        activate: () =>
          menu.push(() => ({
            id: 'howto-kind',
            eyebrow: t('howto.title'),
            title: t('howto.kind.touch'),
            body: [t('tutorial.touch')],
            items: [{ kind: 'button', label: t('common.back'), activate: () => menu.pop() }],
            back: () => menu.pop(),
          })),
      },
      ...MODE_KINDS.map(
        (kind): MenuItem => ({
          kind: 'button',
          label: t(`howto.kind.${kind}` as MessageKey),
          activate: () =>
            menu.push(() => ({
              id: 'howto-kind',
              eyebrow: t('howto.title'),
              title: t(`howto.kind.${kind}` as MessageKey),
              body: [t(`tutorial.${kind}` as MessageKey)],
              items: [{ kind: 'button', label: t('common.back'), activate: () => menu.pop() }],
              back: () => menu.pop(),
            })),
        }),
      ),
      { kind: 'button', label: t('common.back'), activate: () => menu.pop() },
    ],
    back: () => menu.pop(),
  });

  const settingsScreen: ScreenFactory = () => {
    const s = save.settings;
    const volumeItems: MenuItem[] = VOLUME_CHANNELS.map((channel) => ({
      kind: 'slider',
      label: t(`settings.volume.${channel}`),
      value: s.volumes[channel],
      text: t('settings.percent', { value: Math.round(s.volumes[channel] * 100) }),
      change: (value: number) => updateSettings(withVolume(save.settings, channel, value)),
    }));
    return {
      id: 'settings',
      title: t('settings.title'),
      items: [
        {
          kind: 'toggle',
          label: t('settings.language'),
          value: t('settings.languageValue'),
          toggle: () => updateSettings({ ...save.settings, language: tr.lang === 'he' ? 'en' : 'he' }),
        },
        ...volumeItems,
        {
          kind: 'toggle',
          label: t('settings.muted'),
          value: onOff(s.muted),
          toggle: () => updateSettings({ ...save.settings, muted: !save.settings.muted }),
        },
        {
          kind: 'toggle',
          label: t('settings.reducedMotion'),
          value: onOff(s.reducedMotion),
          toggle: () => updateSettings({ ...save.settings, reducedMotion: !save.settings.reducedMotion }),
        },
        {
          kind: 'toggle',
          label: t('settings.assist'),
          value: onOff(s.assist),
          toggle: () => updateSettings({ ...save.settings, assist: !save.settings.assist }),
        },
        {
          kind: 'toggle',
          label: t('settings.textScale'),
          value: t('settings.percent', { value: Math.round(s.textScale * 100) }),
          toggle: () => updateSettings({ ...save.settings, textScale: nextTextScale(save.settings.textScale) }),
        },
        {
          kind: 'toggle',
          label: t('settings.quality'),
          value: t(`settings.quality.${s.quality}` as MessageKey),
          toggle: () => updateSettings({ ...save.settings, quality: nextQuality(save.settings.quality) }),
        },
        {
          kind: 'toggle',
          label: t('settings.highContrast'),
          value: onOff(s.highContrast),
          toggle: () => updateSettings({ ...save.settings, highContrast: !save.settings.highContrast }),
        },
        { kind: 'button', label: t('common.back'), activate: () => menu.pop() },
      ],
      notes: [t('settings.assistHint'), store.writable ? t('settings.autosave') : t('save.writeBlocked')],
      back: () => menu.pop(),
    };
  };

  const statusKey = (status: LoadStatus): MessageKey => `save.status.${status}`;

  const saveScreen: ScreenFactory = () => {
    const best = save.stats.arenaBestTicks;
    return {
      id: 'save',
      title: t('save.title'),
      items: [
        { kind: 'button', label: t('save.export'), activate: exportSave },
        { kind: 'button', label: t('save.import'), activate: () => fileInput.click() },
        { kind: 'button', label: t('common.back'), activate: () => menu.pop() },
      ],
      notes: [
        t(statusKey(loadStatus)),
        t('hub.lights', { done: save.campaign.completed.length, total: MISSIONS.length }),
        t('save.stats', {
          visits: save.stats.arenaVisits,
          clears: save.stats.arenaClears,
          best: best > 0 ? formatDuration(best * STEP_SECONDS) : t('save.noBest'),
        }),
      ],
      back: () => menu.pop(),
    };
  };

  const enterPhoto = (): void => {
    if (phase !== 'paused') return;
    photoMode = true;
    menu.close();
    hud.show(false);
    toasts.show(t('photo.hint'));
  };

  const leavePhoto = (): void => {
    if (!photoMode) return;
    photoMode = false;
    hud.show(true);
    menu.open(pauseScreen);
  };

  const pauseScreen: ScreenFactory = () => {
    const which = run;
    const items: MenuItem[] = [{ kind: 'button', label: t('pause.resume'), activate: resume }];
    if (which && which.kind !== 'training') {
      items.push({ kind: 'button', label: t('pause.restart'), activate: () => void start(which) });
    }
    if (worldOnScreen) items.push({ kind: 'button', label: t('pause.photo'), activate: enterPhoto });
    items.push({ kind: 'button', label: t('pause.settings'), activate: () => menu.push(settingsScreen) });
    items.push(
      which?.kind === 'mission'
        ? { kind: 'button', label: t('pause.leave'), activate: toHub }
        : which?.kind === 'job'
          ? { kind: 'button', label: t('pause.leave'), activate: () => toBoard(which.id) }
          : { kind: 'button', label: t('pause.quit'), activate: toMainMenu },
    );
    return {
      id: 'pause',
      eyebrow:
        which?.kind === 'mission' ? missionTitle(which.id) : which?.kind === 'job' ? jobTitle(which.id) : t('menu.training'),
      title: t('pause.title'),
      items,
      notes:
        pauseReason === 'focus' ? [t('pause.reasonFocus')] : pauseReason === 'pad' ? [t('pause.reasonPad')] : [],
      back: resume,
    };
  };

  function exportSave(): void {
    const blob = new Blob([store.exportText(save)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'gridwake-save.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toasts.show(t('save.exported'));
  }

  const importSave = (text: string): void => {
    const result = store.importText(text);
    if (!result.ok) {
      toasts.show(t(`save.importFailed.${result.reason}`));
      return;
    }
    const languageChanged = result.data.settings.language !== save.settings.language;
    save = result.data;
    loadStatus = 'loaded';
    audio.applySettings(save.settings);
    if (result.saved === 'failed') toasts.show(t('save.writeFailed'));
    toasts.show(result.backupKey ? t('save.imported') : t('save.importedNoBackup'));
    if (languageChanged) tr.setLanguage(save.settings.language);
    else menu.refresh();
  };

  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    void file.text().then(importSave, () => toasts.show(t('save.importFailed.json')));
  });

  // --- Input --------------------------------------------------------------
  const onPadChange = (change: PadChange): void => {
    toasts.show(change.connected ? t('pad.connected') : t('pad.disconnected'));
    if (!change.connected) pause('pad');
  };
  const input = new DomInput(window, world, onPadChange);
  touchControls = new TouchControls(root, input.touch, (key) => t(key as MessageKey), () => pause('manual'));
  tr.onChange(() => touchControls?.relabel());
  applyQuality(save.settings);
  input.attach();

  // Audio may only start after a user gesture.
  const unlockAudio = (): void => audio.unlock();
  window.addEventListener('pointerdown', unlockAudio);
  window.addEventListener('pointerdown', () => {
    if (photoMode) leavePhoto();
  });
  window.addEventListener('keydown', unlockAudio);

  window.addEventListener('blur', () => pause('focus'));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') pause('focus');
  });

  const gates = {
    up: new RepeatGate(),
    down: new RepeatGate(),
    left: new RepeatGate(),
    right: new RepeatGate(),
  };

  // --- Loop ---------------------------------------------------------------
  let last = performance.now();
  const runFrame = (now: number): void => {
    const dt = Math.min(MAX_FRAME_SECONDS, Math.max(0, (now - last) / 1000));
    last = now;
    input.pollPad();

    if (phase === 'playing') {
      // The first touch during play brings up the controls.
      if (touchControls?.root.hidden && scheme && input.pointerType === 'touch') showTouch();
      touchControls?.update();
      const advance = stepper.advance(dt);
      for (let i = 0; i < advance.steps; i++) {
        const actions = resolveActions(PLAY_ACTIONS, PLAY_BINDINGS, input.raw, input.touch);
        input.consumeEdges();
        if (actions.pressed.pause) {
          pause('manual');
          break;
        }
        if (host.tick({ actions, pointer: input.pointer })) break;
      }
      host.render(stepper.alpha);
    } else if (phase === 'paused' || phase === 'finished') {
      host.render(stepper.alpha);
      if (phase === 'finished') {
        finishTimer -= dt;
        if (finishTimer <= 0) finishRun();
      }
    }

    if (photoMode && input.activeContext === 'menu') {
      // Any menu key or button leaves photo mode, back to the pause menu.
      const actions = resolveActions(MENU_ACTIONS, MENU_BINDINGS, input.raw);
      if (actions.pressed.confirm || actions.pressed.back) leavePhoto();
      input.consumeEdges();
    } else if (menu.visible && input.activeContext === 'menu') {
      const actions = resolveActions(MENU_ACTIONS, MENU_BINDINGS, input.raw);
      const handled = menu.handle({
        up: gates.up.update(actions.held.up, dt),
        down: gates.down.update(actions.held.down, dt),
        left: gates.left.update(actions.held.left, dt),
        right: gates.right.update(actions.held.right, dt),
        confirm: actions.pressed.confirm,
        back: actions.pressed.back,
      });
      // A context switch inside handle() already cleared everything.
      if (input.activeContext === 'menu') {
        if (handled === 'back') input.raw.consumeEdgesExcept(MENU_BINDINGS.confirm.keys, MENU_BINDINGS.confirm.buttons);
        else input.consumeEdges();
      }
    } else {
      for (const gate of Object.values(gates)) gate.reset();
    }
  };
  const frame = (now: number): void => {
    runFrame(now);
    requestAnimationFrame(frame);
  };

  world.hidden = true;
  modeLayer.hidden = true;
  audio.setMusic('menu');
  menu.open(mainScreen);
  if (loadStatus === 'corrupt' || loadStatus === 'newer' || loadStatus === 'migrated' || loadStatus === 'unavailable') {
    toasts.show(t(statusKey(loadStatus)));
  }
  requestAnimationFrame(frame);

  if (import.meta.env.DEV) {
    (globalThis as unknown as Record<string, unknown>).__gridwake = {
      phase: () => phase,
      run: () => run,
      save: () => save,
      loadStatus: () => loadStatus,
      writable: () => store.writable,
      render: () => render?.stats() ?? null,
      audio: () => audio.debugState(),
      input: () => ({ context: input.activeContext, pad: input.raw.padId }),
      menu: () => menu.currentId,
      /** Dev only: run frames with synthetic timestamps (for testing when the page gets no animation frames). */
      runFrames: (count: number, fps = 60): void => {
        for (let i = 0; i < count; i++) runFrame(last + 1000 / fps);
      },
      /** Dev only: end the running mission with a given outcome, to walk the result flows. */
      forceOutcome: (success: boolean): void => {
        if (phase !== 'playing') return;
        outcome = success ? { success: true, ticks: 3600 } : { success: false, reason: 'timeout', ticks: 3600 };
        phase = 'finished';
        finishTimer = 0;
      },
    };
  }
}
