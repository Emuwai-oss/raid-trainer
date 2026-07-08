# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

`raid-trainer` (絶妖星乱舞トレーナー) is a browser-based, top-down practice tool for FF14-style raid mechanics. Vite + TypeScript + Canvas, no framework. Data-driven: mechanics are described in JSON and rendered/judged by a small engine. The app is deployed to GitHub Pages as an independent public repo.

## Commands

Run from the `raid-trainer/` directory (the repo root is one level up in this workspace).

- `npm run dev` — Vite dev server (HMR).
- `npm run build` — typecheck (`tsc`) then `vite build`. Use this to verify types; there is no separate lint/test step.
- `npm run preview` — serve the production build.

There are **no unit tests**. Verification is done by running the app and inspecting engine state. In dev, `window.engine` and `window.renderer` are exposed (see `main.ts`), so behavior can be checked via `preview_eval` calling `engine.update(dt, fakeInput)` and reading fields directly — screenshots are unreliable when the preview tab is hidden (rAF stops).

Deploy: pushing to `main` triggers `.github/workflows/deploy.yml` (GitHub Actions → Pages). `vite.config.ts` sets `base` to `/raid-trainer/` only for `build`.

## Coordinate system (critical)

All world math uses: **0° = north (+y), angles increase clockwise**. Arena radius is 20. Helpers in `src/vec.ts`:
- `angleToDir(deg) = { x: sin, y: cos }` — north=+y, east=+x.
- `angleTo(p) = atan2(p.x, p.y)` in degrees.
- `clampToCircle`, `angleDelta`, `perpDist`.

Note Canvas y is downward; `Painter.local()` (in `render.ts` / `types.ts`) converts world→screen. The camera can be freely rotated (drag or arrow keys); player input is camera-relative.

## Architecture

**Data → Engine → Renderer**, wired in `src/main.ts`.

- **`src/data/gimmicks.json`** — the gimmick library: named entries mapping to a `shape` key, a `cast` time, a `mode`, and `params`. Param values may be `"$rand(a,b,c)"`, resolved once per loop by `src/gimmicks/params.ts`.
- **`src/data/timelines.json`** — sequences that place library gimmicks at times.
- **`src/engine.ts`** — the core simulation. Owns player + 7 AI allies, tethers, AoE scheduling, priority/dice markers, camera, pass/fail tallies. `update(dt, input)` advances one frame and fires shape lifecycle hooks. Manual start/stop model: `start()` re-rolls `$rand` and runs until `loopLength`, then sets `running = false` (no auto-loop).
- **`src/render.ts`** — draws arena, gimmicks, actors, tethers, Kefka, markers, callouts.
- **`src/gimmicks/`** — one `ShapeDef` per shape, registered in `index.ts` (`SHAPES`). Adding a shape = new file + one line in `index.ts` + a `gimmicks.json` entry.

### Shape lifecycle hooks (`src/gimmicks/types.ts`)

A `ShapeDef` is `isHit` + `draw` plus optional timed hooks the engine fires by relative time from `startAt`: `onAppear`, `assignAt`/`onAssign`, `callAt`/`onCall`, `lockAt`/`onLock`. Shapes cause side effects through the **`Effects`** interface (implemented in the Engine constructor): `assignDice`, `setupParty`, `spawnAlliesAtCenter`, `spawnTethers`, `assignPriorities`, `spawnKefka`, `resolveTethers`, `setupP1`, `scheduleTetherAoE`, `setCallout`. Shapes must not reach into engine internals directly — go through `Effects`.

### Gimmick modes

`avoid` (fail if standing inside at detonation), `stand` (fail if NOT inside — towers/stacks), `visual` (no judgment; used by the blackhole tether gimmicks, which self-judge via the AoE system).

### Actors

Index 0 = player, 1..7 = AI allies. `engine.actorPos(idx)` resolves either. Allies move toward `target` each frame.

## Tether / "線取り" system (blackhole gimmicks)

This is the most involved subsystem and lives **in the engine**, not the shape, because tether AoEs fire multiple times (not the single-detonate model). Shapes `blackhole` (P2), `blackhole1` (P1), `blackhole3` (P3), `blackhole4` (P4) just place the black holes and call effects.

Key ideas when working here:
- Tethers run from outer black holes to random actors; the player "takes" a line by touching the beam (`TETHER_GRAB` distance). `TETHER_TAKE_GRACE` (1s) after a line (re)spawns, take-back is disabled so the player at center doesn't clip a freshly-assigned AI line.
- AI assignment is **deferred**: an ally is only given a line once it reaches its spread position (`pendingMover`/`pendingIdx`), then the line is `locked` (no further take-back). Player is never auto-assigned — the player must move to take.
- Kefka (`kefkaDeg`) spawns at one of 8 outer directions and is the **reference position (基準位置)**; `resolveInitialTethers` orders tethers clockwise from Kefka and assigns roles.
- Roles are parameterized: `resolveTethers(initialKind, swapKind, ...)` drives normal phases (`tetherMode = "swap"`); after each AoE, `swapTether(n)` hands role `initial n`'s line to `swap n`. JSON `initialKind`/`swapKind` differ per phase (P2 attack→bind, P3 bind→stop).
- **P1 is special** (`tetherMode = "p1"`, `setupP1`/`p1Phase2`): phase 1 is a single West line taken by Attack1 spreading counter-clockwise; after the 1st AoE, phase 2 swaps to South+East lines (Attack1/Attack2) spreading clockwise.

When editing tether logic, keep in mind the two `tetherMode` branches in `update()`'s AoE-fire block, and that `buildLoop()` must reset every tether field.

## Conventions

- Comments and UI strings are in Japanese; match the surrounding style.
- Prefer adding capability through the `Effects` interface and new `ShapeDef`s rather than special-casing in the render/main layers.
