# Gridwake

Neon city, 2087. The grid went dark. Bring it back.

Gridwake is a story-driven 3D game that runs in the browser. You play Noga, a technician and courier, and work with ARIA, the city's mind, to light the city back up one district at a time. It is playable in English and Hebrew (right-to-left), with keyboard, mouse or gamepad.

**AI:** built with the help of AI and reviewed by the developer.

**Status:** the whole campaign is in the game, and automated bot tests play the missions to a win. Manual play-testing is still in progress. Touch controls for phones are new and have not been verified on a physical phone yet.

## What is in the game

- Three districts and twelve missions on a hub map, with four play styles:
  - **Driving:** a courier van with boost and drift.
  - **On foot:** a disconnector and surge charges against corrupted machines. Machines power down; nobody is hurt.
  - **Breaches:** junction, cipher, recall and data worm puzzles under an alarm.
  - **Grid defense:** power turrets through pylons and hold the substation against waves.
- Six conversations with trust choices that lead to one of three endings.
- Side work: a courier board, field calls, grid shifts, terminal breaches and a training yard.
- A garage with three vans and upgrades, a codex, how-to-play cards, achievements and records.
- Assist mode, text size and high contrast settings.

## Run it

You need [Node.js](https://nodejs.org/) 24 or newer and [pnpm](https://pnpm.io/) 11.

```
pnpm install
pnpm dev
```

Then open `http://127.0.0.1:5191`. The dev server listens on this computer only.

For a production build, run `pnpm build` and then `pnpm preview`.

## Checks

```
pnpm typecheck
pnpm test
pnpm build
pnpm clean-room
pnpm licenses
```

The tests also enforce the code boundaries: the core, the game rules and the simulations do not touch Three.js, the DOM, the clock or random numbers.

## Controls

| Where | Keyboard and mouse | Gamepad |
|---|---|---|
| Driving | W / S drive and brake, A / D steer, Space boost, Shift drift | Triggers drive and brake, stick steer, A boost, X drift |
| On foot | WASD move, mouse aim, Space or click fire, Shift dash, R reload, E swap, Q charge | Left stick move, right stick aim, A or RT fire, X dash, B reload, RB swap, Y or LT charge |
| Grid defense | Arrows or mouse choose a cell, Space or click place or remove a pylon, Shift start now | D-pad or stick, A, X |
| Grid shifts | Space or click place, Shift or right-click remove, R repair, E change structure | A, X, B, RB |
| Breaches | Arrows choose, Space open, turn or commit, Shift turn back, click and right-click | Stick or D-pad, A, X |
| Pause | Esc or P | Start |
| Menus | Enter select, Esc back | A select, B back |

Keys are read by their physical position, so they also work with a Hebrew keyboard layout. The in-game hints show the controls for each mode.

On a touch screen, the left thumb moves or steers, the right side aims and acts, grid defense is tap-to-build, and the puzzles are played by tapping.

## How it is built

TypeScript, [Three.js](https://threejs.org/), Vite and Vitest. Game rules and simulations run at a fixed 60 Hz and are separate from the 3D views, so they can be tested without a browser. Three.js is the only runtime library.

## Original content

The code, graphics and sound are original or generated in code. Any non-code asset has to be listed in `PROVENANCE.json`, and `pnpm clean-room` checks this.

## Deploy

Vercel deploys from its Git integration as before. Every push to the default branch also deploys to Cloudflare Pages (project `gridwake`) through `.github/workflows/cloudflare-pages.yml`, which builds the site and uploads `dist/`. The workflow needs the repository secrets `CLOUDFLARE_API_TOKEN` (permission "Cloudflare Pages: Edit") and `CLOUDFLARE_ACCOUNT_ID`; without them it builds and skips the upload.

## Privacy and security

Your save stays in your browser and the game itself sends nothing: see [`PRIVACY.md`](PRIVACY.md) ([Hebrew](PRIVACY.he.md)). To report a vulnerability, see [`SECURITY.md`](SECURITY.md).

## License

Gridwake is released under the MIT License (see [`LICENSE`](LICENSE)). Three.js has its own MIT license; the build writes its text to `dist/licenses.txt`.

[by Solvaris](https://solvaris-website.pages.dev/projects/gridwake/) · [More games, extensions and tools](https://solvaris-website.pages.dev/)
