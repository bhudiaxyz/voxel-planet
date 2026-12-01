# AGENTS

Instructions for coding agents working in this repository. Explicit user instructions take priority.

## Project facts

- First-person explorer on a procedurally generated spherical voxel planet: TypeScript, Vite, three.js r185, nipplejs for touch. Package manager npm. `CONTRIBUTING.md` is the developer reference (architecture, every subsystem, tuning tables); `README.md` is player-facing.
- Commands (Node 23.6+ for `check`, which uses native TypeScript stripping):
  - `npm run dev`: dev server at `http://localhost:5161/voxel-planet/` (the script's port wins over `vite.config.ts`'s 5170).
  - `npm run typecheck`.
  - `npm run check`: nine headless scripts in `scripts/check-*.ts` (controls basis, GPU tiers, dog path, trees, rivers, sky islands, landmark names, walker, sky frame). This is the test suite; there is no test framework. See CONTRIBUTING.md §17.
  - `npm run build`: typecheck plus production bundle to `dist/`.
  - `npm run preview`: serves `dist/` on port 5161.
  - `npm run format`: Prettier. Run it on the files you touch only.
- Layout (`src/`, details in CONTRIBUTING.md §1): `core/` grid, blocks, palette, RNG, noise, mesher, streamer and voxel shaders; `world/` generation passes, vegetation, water, landmarks; `player/` walk, drone, fly, dog, pathfinder, shared walk rules; `render/` renderer, tiers, sky, lighting, day/night, post-processing, camera, map; `fx/` particles, birds, clouds, critters; `ui/` HUD, pause, settings, touch controls, locations. `main.ts` is the composition root and frame loop.
- `docs/superpowers/` holds historical plans and specs from the port off the flat `voxel-world`. Names in them are out of date; trust the code and CONTRIBUTING.md.
- **Everything is on a cube-sphere.** A voxel is `(face, u, v, layer)` and up is the radial layer axis. Cross face seams with `crossFaceUV`; never assume flat `x/y/z` or a single face (CONTRIBUTING.md §2).
- **Generation is deterministic per seed** and runs as ordered whole-grid passes (terrain, rivers, scatter, landmarks). Each stage owns its RNG stream; keep it that way so retuning one stage doesn't move another's output. Checks generate seed 1337 and depend on this.
- **Generation owns the grid.** Only generation passes write voxels; after `buildSphereWorld` returns the grid is read-only, and chunk meshes, far field, distance maps and the pathfinder cache from it without invalidation.
- **Blocks:** add them with `registerBlock` at the top level of the module that places them, and choose the look through flags (`groundMat`, `rockStyle`, `barkStyle`, `pattern`, `sway`) before writing shader code. Block ids follow module-load order, so never persist them (saves, URLs, caches). Steps are in CONTRIBUTING.md §2a "Adding a block".
- **Materials are shared, never cloned per chunk.** Per-chunk shader state goes through `onBeforeRender`.
- **The look comes from shaders, not textures**: surface detail in the voxel fragment shader (`core/voxel.ts`), fog, mist, AO and cloud shadows in the post pass (`render/postfx.ts`).
- **GPU quality comes only from `render/gpu-tier.ts`** (`high`, `mobile-high`, `mid`, `low`, `very-low`). Add a field to `TIER_SETTINGS` rather than branching on GPU or device elsewhere; one code path, features switched by tier flags and `#define`s. Test with `?tier=`. Classification changes need a case in `scripts/check-tiers.ts`.
- What blocks a ground walker lives in `player/walk-rules.ts`, shared by the player and the dog. Change it there, not in either caller.
- Pause gates input only; the world, drone and day/night keep updating by design.
- Settings persist in localStorage (`ui/settings.ts`, versioned with `_version`). Add fields with defaults; don't rename or repurpose existing keys.
- Debug hooks: `window.__game`, `window.__fps`; URL params `?seed=`, `?palette=`, `?tier=`, `?capture=1`, `?shadow=` (CONTRIBUTING.md §18).
- Known gaps are listed in CONTRIBUTING.md §18. Don't "fix" one as a side effect of another task; if you fix one, remove it from that list.
- Pushes to `main` deploy to GitHub Pages (`.github/workflows/deploy-pages.yml`).

## Working

- Read the files the user names first, then expand only as far as needed (callers, consumers, the related check). Use `rg` and targeted globs; skip `node_modules`, `dist` and lockfiles.
- Make the smallest change that fully solves the task. No unrelated refactors, cleanup, dependency changes or formatting.
- Follow existing conventions and reuse existing helpers before adding new ones (`world/veg-geom.ts` for detail meshes, `core/rng.ts` for randomness, `core/geoutil.ts` for sphere directions). Avoid abstractions for a single use.
- No `any`, `@ts-ignore` or loosened compiler settings to make code compile. Use assertions only where the invariant is real.
- Code imported by the Node checks (`core/`, `world/`, `player/`) must not touch the DOM at module load, and must avoid TypeScript-only runtime syntax (parameter properties, enums, namespaces) that Node's type stripping can't run.
- Browser code: no Node-only APIs. Clean up listeners, observers, timers and GPU resources (`geometry.dispose()`, render targets) when their lifecycle ends. Avoid allocation and DOM queries in the frame loop; chunk meshing stays inside the per-frame `buildBudgetMs`.
- Guard `localStorage` / `sessionStorage` access; it throws in blocked or private modes.
- Insert names and labels with `textContent`, never raw HTML.
- Don't add, remove or upgrade dependencies unless the task needs it.
- All names, landmarks, art and colour themes are original. Don't copy layouts, names or assets from existing games.

## Comments and docs

- Every source file opens with a JSDoc header: one-line summary, then Purpose, Operations, Usage, See also. Keep it accurate when the file changes. File layout is imports, then constants/classes/types/statements in order, then private functions, then exported functions (CONTRIBUTING.md §1); don't reorder constants, since `registerBlock` ids depend on load order.
- Inline comments explain non-obvious constraints, invariants and browser or GPU quirks, never what the code plainly does. No diary notes or instructions to agents in source.
- When a change invalidates documentation, update it in the same change: technical detail and tuning tables in `CONTRIBUTING.md`, player-facing features and controls in `README.md`.

## Testing and verification

- New generation rules, walker or pathfinding behaviour, or tier classification changes get an assert in the matching `scripts/check-*.ts` (add a new script to the `check` npm script if none fits). Keep checks deterministic. Never weaken an assert to make it pass.
- After a change, run the narrowest relevant check: usually `npm run typecheck` and `npm run check`. Add `npm run build` for entry-point or build changes.
- Visual changes: look at the running app (Playwright screenshots work with `--use-angle=swiftshader` and `?capture=1`; SwiftShader classifies as `low`, so pass `?tier=` for the tier you need) on a desktop viewport and a touch phone in both orientations.
- If something can't be verified, say exactly what and why. Don't claim it works.

## Safety

- Preserve user changes unrelated to the task. Don't revert code because it differs from what you expected.
- Never commit, push, change branches, rewrite history or delete files unless asked. Pushing to `main` publishes the site.
- Don't bypass hooks or checks (`--no-verify`, disabled asserts).
- Never expose secrets. Browser-exposed env values are public.

## Reporting

- Be concise. Give the root cause first on failures, and state what was verified and what wasn't.
- Keep post-change summaries short (about five bullets). Reviews, plans and explanations the user asks for can be as long as they need.
