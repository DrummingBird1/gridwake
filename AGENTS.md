# Gridwake

Single source of truth for any AI agent working in this repository (Claude, Codex, Copilot, Cursor, Gemini, ChatGPT, Grok, OpenCode). `CLAUDE.md` only imports this file. Keep it self-contained: do not point to files outside the repository.

<!-- BEGIN core-rules v2 (generated from the shared core-rules.md; do not edit by hand) -->

## Core rules (apply to every agent)

- Read this file first. If `HANDOFF.local.md` or `NOTES.local.md` exist next to it, read them too (local only, not in git).
- Never push, force-push or create remotes unless the owner explicitly asks. Work on a branch named `agent/<tool>-<topic>`; merge to `main` only through a pull request.
- Never commit or print secrets (`.env`, keys, tokens). Keep personal paths, emails and private repo names out of tracked files.
- Package managers: JavaScript uses the one the repo's lockfile shows (`npm` for `package-lock.json`, otherwise `pnpm`), Python uses `uv`. Do not switch without being asked.
- Dev servers listen on `127.0.0.1` only, unless the owner asks otherwise.
- Do not delete or overwrite user data. Move it to an archive folder or ask first, and do a dry run before bulk changes.
- Make the smallest change that solves the task. Run this project's own check and test commands (see Run and Test in this file) and say what you ran and what you could not verify.
- If you have no access to the repository (a chat-only agent), return a unified diff or complete files, and list what the owner should verify.

<!-- END core-rules -->

## Purpose

Gridwake is a story-driven 3D browser game: a neon city in 2087 whose power grid has gone dark. A hub map leads to three districts; each district has four missions, one per game mode (drive, on-foot combat, hacking puzzles, grid defense). Trust choices in dialogue lead to one of three endings. Hebrew (right-to-left) and English. Desktop first (keyboard, mouse, gamepad), with touch controls for phones. License: MIT.

## Type

Node.js (pnpm)

## Run

- `pnpm run dev`
- `pnpm run build`
- `pnpm run preview`

## Test

- `pnpm run typecheck`
- `pnpm run test`
- `pnpm run build`
- `node scripts/clean-room-check.mjs` (also `pnpm run clean-room`)
- `pnpm run licenses` (every runtime dependency has a license; the build writes `dist/licenses.txt`)
- Manual: `pnpm run dev`, open `http://127.0.0.1:5191`, play in Hebrew and English with keyboard (including a Hebrew layout) and, when available, a gamepad.

## Rules

- Code, comments and docs are in English.
- Branches: `agent/<tool>-<topic>`, one topic per branch.

### Code layout and boundaries

- `src/core` (loop, mode contract, tick timers), `src/physics`, `src/game` (rules, settings, progress) and every `src/modes/<mode>/sim` are pure: no Three.js, no DOM, no `Date.now`, `Math.random`, `performance.now` or timers. `tests/boundaries.test.ts` enforces this and the other import rules (core imports only core; nothing imports `src/app` except `src/main.ts`; modes never import each other; a sim never imports its view).
- `src/content` holds place data (the district layout) and is pure too. `src/kit` holds what modes share at runtime: the mode context and the 3D city.
- `src/modes/<mode>/view` draws with Three.js and only reads sim state. `src/render` owns the single WebGL renderer. `src/ui` is DOM. `src/app` wires everything and is the only place that applies mode results and writes the save.
- Mode contract (`src/core/mode.ts`): `load`, `step` (exactly one 1/60 s tick), `render(alpha)`, `setPaused`, `dispose`. A mode returns its result once from `step`; it never saves. Mission modes get a `ModeContext` (`src/kit/context.ts`) and return a `MissionOutcome`; campaign rules live in `src/game/campaign.ts`.
- Every mission sim gets a bot test that plays it to a win, and a test that doing nothing loses.
- Dev builds expose `__gridwake` in the console (state readouts, `runFrames`, `forceOutcome`) for testing in a background tab. It is not in production builds and is not a player feature.
- Loop: fixed 60 Hz, at most 5 catch-up ticks per frame, paused on focus loss. Count timers in ticks (`src/core/ticks.ts`), never in wall-clock time. Randomness in sims comes only from a seeded generator in `src/core` (add it there when first needed).
- Packages: only `three` and `three/addons/*` at runtime; adding another needs the owner's approval.

### Input

- Bind keys by `KeyboardEvent.code` (physical key), never `key`, so a Hebrew layout works. Actions are grouped by context (`menu`, `play`) in `src/input/actions.ts`; every menu action must have a key and a gamepad button.
- Bound keys are `preventDefault`-ed in their context, and entering play blurs the focused element, so a hidden button never catches game keys.
- Touch: declare zones and floating sticks in the `TouchLayout` registry (normalized, never mirrored); each play mode has a scheme in `src/input/touch-layouts.ts`. Touch controls answer fingers and pens only, never the mouse.

### Text and direction

- Every UI string is a key in `src/i18n/en.ts` and `src/i18n/he.ts`. A missing key fails the type check; tests check placeholders match and Hebrew strings are Hebrew.
- UI CSS uses logical properties (`inline`/`block`, `start`/`end`). The 3D world, the hub map and puzzles are never mirrored for right-to-left.
- No emoji in game sources (the clean-room check rejects them); use drawn or text icons.

### Save

- `src/save`: one `localStorage` key with `format` and `version`. To change the format: bump `SAVE_VERSION`, add a step to `MIGRATIONS` (steps are permanent), and add a fixture in `tests/fixtures/save-v<N>.json` with a test that loads it.
- A corrupt or newer save is copied to a numbered backup key first and never overwritten in place; a newer save turns writes off for the session.

### Clean room

- Everything is original or generated in code. No third-party code, art, sound, names or brands.
- Non-code assets need an entry in `PROVENANCE.json` (allowed: original, OFL-1.1 fonts, CC0-1.0). Banned names live in `scripts/clean-room-terms.json`; a git-ignored `clean-room.local.json` may add more.
- Do not name files or content with patterns the ignore block in `.gitignore` hides from git: `*secret*`, `*credential*`, `build/`, `Library/`, `Temp/`, `Saved/`, `coverage/`, `*.wav` (for example use `hidden-ending`, not a name with "secret").

## Do not

- Do not commit `.env`, keys, tokens or other secrets.
- Do not add large binaries (archives, video, audio, executables) to git; decide on LFS or external storage first.
- Do not push or create a remote without the owner's explicit approval.

## State

- Public repository, default branch `main`, licensed MIT. No tags or releases yet. Do not tag, release or deploy without the owner's go-ahead.
- Open checks: manual play-through of the campaign, and the touch controls on a physical phone.

## Handoff

- Recent changes, unpushed work and open items are kept in `HANDOFF.local.md` next to this file. It is git-excluded and exists only on the owner's machine: read it when it is there, and do not copy its content into tracked files.
