# Voxel Planet — Design & Architecture

Developer reference for the current codebase. For user-facing documentation see [README.md](README.md).

Voxel Planet is a first-person explorer on a procedurally generated spherical voxel planet (Three.js r185, TypeScript, Vite). The world is a cube-sphere grid of voxels meshed in streamed chunks, rendered through a custom post-processing chain. Controls and several systems (sky, tiers, touch layout) mirror the sibling project planet-explorer.

All paths below are relative to `src/` unless noted. Palette colours are stored in Three's linear working space; hex inputs are sRGB and converted by `THREE.Color`. User-facing controls are listed in [README.md](README.md).

## Contents

- [Architecture at a glance](#architecture-at-a-glance)
- [Running](#running)
- [1. Source layout](#1-source-layout)
- [2. Sphere grid (core/voxel.ts, core/geoutil.ts)](#2-sphere-grid-corevoxelts-coregeoutilts)
  - [2a. Voxel block management (architecture)](#2a-voxel-block-management-architecture)
- [3. World assembly (world/world.ts)](#3-world-assembly-worldworldts)
- [4. Terrain generation (world/terrain.ts, world/trees.ts, world/plants.ts)](#4-terrain-generation-worldterraints-worldtreests-worldplantsts)
  - [4a. Fresh water (world/rivers.ts)](#4a-fresh-water-worldriversts)
- [5. Chunk streaming and meshing (core/voxel.ts)](#5-chunk-streaming-and-meshing-corevoxelts)
- [6. Voxel material shader (core/voxel.ts)](#6-voxel-material-shader-corevoxelts)
- [7. Vegetation (world/vegetation.ts)](#7-vegetation-worldvegetationts)
- [8. Water (world/water.ts, world/distance-maps.ts)](#8-water-worldwaterts-worlddistance-mapsts)
- [9. Sky and lighting](#9-sky-and-lighting)
- [10. Post-processing (render/postfx.ts)](#10-post-processing-renderpostfxts)
- [11. Palette system (core/palette.ts)](#11-palette-system-corepalettets)
- [12. GPU tiering (render/gpu-tier.ts)](#12-gpu-tiering-rendergpu-tierts)
- [13. FX (fx/)](#13-fx-fx)
- [14. Player](#14-player)
- [15. Dog (player/path.ts, player/dog.ts)](#15-dog-playerpathts-playerdogts)
- [16. Controls, UI and map](#16-controls-ui-and-map)
- [17. Checks and tooling](#17-checks-and-tooling)
- [18. Debug hooks and known gaps](#18-debug-hooks-and-known-gaps)

### Architecture at a glance

```
 seed ─► terrain.ts ─► rivers.ts ─► scatter (trees, plants) ─► landmarks.ts
             │  SphereVoxelGrid: 6 faces × 400² columns × 96 layers
             ▼
 chunk streamer (voxel.ts) ──meshes──► voxel material ──┐
      │ ChunkListener                                    ▼
      ▼                                   scene ─► SceneDepth ─► Atmosphere ─► Bloom ─► Rays ─► Grade ─► AA
 vegetation.ts (lazy patches)               ▲       (postfx.ts: fog, mist, AO, cloud shadows, sky blend)
 water.ts (sea sphere) ◄─ distance-maps.ts ─┘
 fx/ (clouds, birds, particles, critters) · player/ (walk, drone, fly, dog) · ui/
```

What a newcomer needs to know first:

1. **Everything lives on a cube-sphere.** A voxel is `(face, u, v, layer)`; "up" is the layer axis, i.e. radial. Code ported from a flat world maps `(x, y, z)` to `(u, layer, v)` within a face, and crosses face seams through `crossFaceUV` (section 2).
2. **Generation is a fixed sequence of whole-grid passes**, deterministic for a seed. Each stage owns its RNG stream, so retuning one stage never moves another's output.
3. **Rendering streams chunks** around the viewer, meshed on the main thread under a per-frame time budget. Beyond the stream radius a low-resolution far-field shell dithers in where streamed chunks dither out. The shell skips the detail and canopy shading (`FAR_FIELD` define), so its colour is scaled by 0.78 to keep flat palette tops from reading pale grey under the haze.
4. **The look comes from shaders, not textures.** Block surface detail, foliage, bark and water ripples are procedural in the voxel fragment shader; fog, mist, AO and cloud shadows are one full-screen post pass reading the depth buffer.
5. **Quality scales by GPU tier** (section 12): one code path everywhere, features switched by tier flags and `#define`s.

### Running

Node.js 18+ (23.6+ for `npm run check`, which relies on native TypeScript stripping).

```bash
npm install
npm run dev        # http://localhost:5161/voxel-planet
npm run build      # production bundle -> dist/
npm run check      # sanity checks (section 17)
```

---

## 1. Source layout

```
index.html                    Boot overlay (#boot) markup, fonts, entry script /src/main.ts
vite.config.ts                base '/voxel-planet/', manual 'three' chunk (server.port 5170 is overridden by npm scripts)
scripts/
  check-controls.ts           Movement-basis invariant (tangentBasis vs camera)
  check-tiers.ts              classifyGpu device table
  check-dog-path.ts           Pathfinder on a hand-built patch
  check-sky-frame.ts          JS mirror of the sky _toSky rotation
  check-trees.ts              Generates a planet; fails if vegetation volume collapses
  check-rivers.ts             Generates a planet; fails if fresh water stands above its bank
  check-islands.ts            Ground under every sky island is the real terrain, not the island
  check-names.ts              Every landmark kind has a name pool; every landmark name is distinct
  ts-resolve.mjs              Node module hook: resolves extensionless './x' imports to './x.ts'
src/
  main.ts                     Startup, wiring, frame loop, key bindings, palette live-switch, window.__game
  styles.css                  Boot screen, shared CSS variables
  global.d.ts
  core/
    voxel.ts                  SphereVoxelGrid, crossFaceUV, MeshBuffer, chunk mesher, chunk streamer, far field, voxel material/edge/glow shaders
    blocks.ts                 Block library: BLOCKS, BLOCK_BY_ID, BlockDef, PATTERN / ROCK / GROUND_MAT ids, registerBlock
    palette.ts                Colour: SKY/LIGHT/FOG/WATER/GRADE, VoxelPalette themes, NATURAL filter, setVoxelPalette (recolours blocks.ts)
    rng.ts                    Seed words, mulberry32 makeRng, hash/value-noise helpers
    noise3.ts                 Perlin Noise3 with fbm (terrain)
    names.ts                  Landmark name pools per kind (ported from planet-explorer)
    geoutil.ts                basisFromCode, columnDir, dirToFaceUV
  world/
    world.ts                  buildSphereWorld: generation order, streamer, vegetation, water
    terrain.ts                Elevation, terracing, surface/rock, desert, scatter pass (drives placement)
    trees.ts                  Bark/leaf blocks, altitude zones (zoneOf, ZONE), species mixes, tree builders
    plants.ts                 Plant blocks: voxel bushes/shrubs/cacti and the sprite-plant marker blocks (PLANT, obstacleH); GROUND table; builders
    rivers.ts                 Fresh water: rivers, streams, lakes, ponds carved into the land (RIVER_WATER)
    vegetation.ts             Lazy per-patch meshes of everything non-voxel on the ground: grass, flowers, sprite plants (drawPlant), reeds, lilies, vines, logs, mushrooms, rocks; walker obstacle map
    rocks.ts                  Boulders, scree, slabs, tors, standing stones, pebbles by altitude zone
    veg-geom.ts               Shared detail-mesh primitives: QuadBuffer, tangent frame, box/boxYawed/root, tuft, Rng
    water.ts                  Sea sphere shader
    distance-maps.ts          Per-column distance fields baked once: wet (to water; plants, critters) + shore (sea to land; atlas + SHORE_GLSL)
    landmarks.ts              Eleven landmark kinds, sky islands, names, site picker
  player/
    controller.ts             Walking physics on the sphere (SphereController)
    drone.ts                  Auto-cruising terrain-following drone
    fly.ts                    Free-flight mode
    dog.ts                    Companion dog (model, heel/fallback logic, animation)
    path.ts                   Incremental column-grid A* with seam crossing
    walk-rules.ts             What blocks a ground walker (trunks, bushes, cacti; tall sprites, rocks, logs), shared by player and dog
  render/
    renderer.ts               WebGLRenderer setup
    gpu-tier.ts               Tier detection and TIER_SETTINGS
    lighting.ts               Atmosphere class: fog patch, sky dome, sun/hemi/fill/ambient lights
    sky.ts                    Shared GLSL sky model (skyRadiance, night add-ons, aurora)
    day-night.ts              Time-of-day keyframes and light/sky animation
    postfx.ts                 EffectComposer chain and shaders (atmosphere, crepuscular, grade)
    fp-camera.ts              FPCamera, tangentBasis, input state
    map.ts                    Equirectangular planet map overlay
    planet.ts                 PLANET_RADIUS_DEFAULT only
  fx/
    particles.ts              Petals, motes, pollen (instanced, GPU-animated)
    birds.ts                  Flocks crossing the sky
    clouds.ts                 Instanced voxel clouds
    critters.ts               Butterflies (day) and fireflies (night)
  ui/
    hud.ts                    Time chip, altitude chip, shortcut hints, settings button
    pause.ts                  Esc pause menu with binding list
    settings.ts               Settings panel, persistence, palette select
    touch-controls.ts         nipplejs joystick, swipe-look, action buttons
    locations.ts              Locations panel: teleport to landmarks and sky islands
```

**File headers.** Every source file opens with a JSDoc block in the same shape: a one-line purpose, then *Purpose*, *Operations* (how it works, invariants, ordering), *Usage* (exports, callers, an example) and *See also* (related files and the CONTRIBUTING.md section). When you change what a file does, update its header in the same edit.

**File order.** Every `.ts` file is laid out top to bottom as: imports (including `export ... from`), then constants, classes, types and top-level statements in their original order, then private functions, then exported functions. Only imports and function declarations were moved to get there; both are hoisted, so the order changes nothing at runtime. Constants, classes and statements keep their relative order because they are not hoisted, and because `registerBlock` assigns block ids in module-load order. Related constants sit together without blank lines between them.

---

## 2. Sphere grid (`core/voxel.ts`, `core/geoutil.ts`)

The planet is a cube projected onto a sphere ("cube-sphere"). Each of the six cube faces holds a `FACE_RES x FACE_RES` array of columns; each column holds `SHELL_DEPTH` radial layers.

| Constant | Value | Meaning |
| --- | --- | --- |
| `PLANET_RADIUS` | 350 | World radius of layer 0's inner surface |
| `FACE_RES` | 400 | Columns per face edge (960,000 columns total) |
| `SHELL_DEPTH` | 96 | Layers per column |
| `CHUNK` | 16 | Columns per chunk edge (25 x 25 chunks per face, 3,750 total) |

A voxel at `(face, u, v, layer)` occupies radius `PLANET_RADIUS + layer` to `+ layer + 1`. Layer 11 is the sea layer (`SEA_LAYER = 11`, redefined in terrain, world, water, distance-maps, landmarks, vegetation, map, and main); the sea surface sphere is at radius `PLANET_RADIUS + 11 - 0.5`.

### Face codes and bases

Face codes: 0 = +X, 1 = -X, 2 = +Y, 3 = -Y, 4 = +Z, 5 = -Z. `basisFromCode(code, normal, tangentU, tangentV)` in `geoutil.ts` produces the face basis: normal is +/- the axis `code >> 1`; `tangentU` is (0,1,0) except for the Y faces where it is (1,0,0); `tangentV = normal x tangentU`. `voxel.ts` exports the same basis as precomputed tables, `FN`, `FTU` and `FTV` (one row per face). They are the only copy in TypeScript: the far-field builder in `voxel.ts` and the dog's pathfinder (`player/path.ts`) use them rather than keeping their own. They must agree with `basisFromCode`, which computes the basis instead of storing it, and with the GLSL copy in `distance-maps.ts` (SHORE_GLSL).

A column centre direction is `normalize(n + tu*(2(u+0.5)/FACE_RES - 1) + tv*(2(v+0.5)/FACE_RES - 1))` (`columnDir`). `dirToFaceUV(dir, faceRes)` inverts it: dominant axis picks the face, then `u, v` are `floor(((d.tu/d.n + 1) * faceRes) / 2)`, clamped to `[0, faceRes)`.

### `SphereVoxelGrid`

| Member | Description |
| --- | --- |
| `data: Uint8Array` | `6 * FACE_RES^2 * SHELL_DEPTH` block ids (about 92 MB). Index: `((face*FACE_RES + v)*FACE_RES + u)*SHELL_DEPTH + layer` |
| `surfaceLayer: Int16Array` | Highest non-air layer per column (-1 if empty). Index: `(face*FACE_RES + v)*FACE_RES + u`. Maintained by `set`: raised on any non-zero write, rescanned downward when the top voxel is cleared |
| `plants: Uint8Array` | Per-column ground-cover block id (0 = none). Plants are not voxels; the vegetation layer draws them as sprites. `setPlant` / `plantAt` |
| `get/set` | Bounds-checked; out-of-range reads return 0, out-of-range writes are ignored |
| `isSolid` | Non-air and not a water block |
| `isSolidGlobal` | Like `isSolid`, but out-of-range `u/v` is translated through `crossFaceUV` (used by the mesher for neighbour lookups and AO across seams) |
| `columnTop` | `surfaceLayer`, or -1 out of range. Includes trunks and leaves |
| `groundColumnTop` | Walkable ground connected to the planet. Walks **up** from layer 0 through contiguous blocks to the first air gap (so floating islands above are ignored), then down past `sway`, `isTrunk` and `isWater` blocks. Walking down from the column top instead read a sky island's grass as ground and snapped the player up onto it. The player wades through river water onto the bed |
| `standTop(face, u, v, maxLayer, leavesBelow?)` | Highest standable layer at or **below** `maxLayer`: the first block going down that isn't air, leaves (sway, not solid), a trunk or water; leaves count too when below `leavesBelow` (the walker's feet), so crowns hold you from above. Unlike `groundColumnTop` it can return a floating island's top: the caller picks the height to look down from. The walker looks from its own feet (so under an island it finds the terrain, on one it finds the island); landing looks from the flyer's height |
| `surfaceRadius` | `PLANET_RADIUS + groundColumnTop + 1` (just `PLANET_RADIUS` if the column is empty): the planet-connected ground. Used by the dog, critters, teleports and the walker's spawn; the walker itself uses `standTop` |

### `crossFaceUV(face, u, v)`

Converts an out-of-range `(u, v)` on `face` to the canonical `[face, u, v]`. It builds the unnormalised cube-space vector for the (possibly out-of-range) column centre, picks the dominant axis for the new face, and re-projects onto that face's basis, clamping to `[0, FACE_RES-1]`. Cube faces are not isometric across seams (columns shrink toward corners), so this is a nearest-column mapping, not a bijection; the mesher's AO and the pathfinder accept that.

### 2a. Voxel block management (architecture)

How blocks are defined, stored, turned into GPU resources and released. The design goal: **one byte per voxel in the world, everything else derived on demand**, with every derived resource owned by exactly one module and rebuilt rather than patched.

#### Three layers

```
 DEFINITIONS (core/blocks.ts)        STORAGE (core/voxel.ts)              RENDER RESOURCES (core/voxel.ts, world/vegetation.ts)
 ─────────────────────────────       ──────────────────────────           ─────────────────────────────────────────────
 BlockDef records, by id            SphereVoxelGrid                      per loaded chunk (ChunkRecord):
   BLOCKS     built-ins 1..59         data      Uint8 id per voxel  ──►    solid mesh  (2 draw groups: solid | leaves)
   registerBlock  60..250             surfaceLayer  Int16 per column       glow mesh   (emissive blocks)
   BLOCK_BY_ID[id] → BlockDef         plants    Uint8 per column           edge lines  (outline tier only)
 colours mutated in place by                                             per vegetation patch (32×32 columns):
 setVoxelPalette (core/palette.ts)   written only during generation        grass / plants / rocks mesh
                                     (terrain → rivers → scatter →       shared: 4 materials, 1 noise texture,
                                      landmarks), read-only after          the far-field shell (1 mesh)
```

1. **Definitions** are plain objects (`BlockDef`), one per id, looked up through the dense array `BLOCK_BY_ID`. They hold colours (`THREE.Color`, linear), the surface `pattern`, and flags (`sway`, `solid`, `isTrunk`, `isWater`, `emissive`, `groundMat`, `rockStyle`, `barkStyle`, `fringe`...). Nothing per-voxel lives here.
2. **Storage** is the `SphereVoxelGrid`: a single `Uint8Array` of ids for all 92 M voxels, plus two per-column arrays. Ids are the *only* thing the world stores; a voxel has no colour, light value or orientation. That keeps the world at ~94 MB total and makes every query (`isSolid`, `groundColumnTop`, the mesher's neighbour tests) a typed-array read followed by a `BLOCK_BY_ID` lookup.
3. **Render resources** are derived from storage on demand, a chunk at a time, by the streamer (section 5). They are disposable: anything rendered can be thrown away and rebuilt from the grid and the definitions, which is how palette changes, teleports and tier-driven detail changes are handled.

#### Lifecycle of a block id

| Stage | Where | What happens |
| --- | --- | --- |
| Define | module load: `core/blocks.ts` (built-ins), then feature modules (`world/trees.ts`, `plants.ts`, `rivers.ts`, `landmarks.ts`) calling `registerBlock` at top level | Id assigned (sequential from 60), `BlockDef` stored in `BLOCKS[name]` and `BLOCK_BY_ID[id]` |
| Colour | `setVoxelPalette` (`core/palette.ts`) at startup and on theme switch | Palette-driven blocks' `top/side/bottom/tint` mutated in place; constant blocks (wood, snow, landmark stone) untouched |
| Place | generation passes, in order (section 3) | `grid.set(face, u, v, layer, id)`; `surfaceLayer` maintained incrementally; ground cover goes to `grid.plants`, not to a voxel |
| Mesh | `buildSphereMeshChunk` → `meshSphereFaceRegion`, when a chunk enters the stream radius | Visible faces only; the def's colours and flags are baked into vertex attributes (see [Shading flags](#shading-flags)) |
| Shade | voxel fragment shader | Flags decoded to one `pat*()` surface function, then shared lighting |
| Release | `unloadChunk` when the chunk leaves the radius + `UNLOAD_MARGIN` | Meshes removed from their root group, `geometry.dispose()` frees the GPU buffers; the vegetation listener frees its patch |

#### Ownership rules

- **Generation owns the grid.** Only the generation passes write voxels; after `buildSphereWorld` returns, the grid is read-only. Rendering and gameplay can therefore cache anything derived from it (chunk meshes, the far field, the shore and wet maps, the pathfinder's view) without invalidation logic. If runtime editing is ever added, it needs a per-chunk dirty flag that re-queues the chunk *and its neighbours* (faces, AO and outlines read a 1-column halo).
- **The streamer owns chunk resources**, keyed by integer `chunkId`. Nothing else holds a reference to a chunk mesh; the vegetation layer hears about chunks only through `ChunkListener` and owns its own patch meshes, reference-counted by the chunks under them.
- **Materials are shared, never per chunk.** Every chunk uses the same `[solid, leaf]` material pair, glow and edge materials (`createMeshRoots`). Per-chunk state that the shader needs (the fade-in alpha) is set in `onBeforeRender`, not via material clones, so there is one shader program per variant no matter how many chunks are loaded.
- **Definitions are global and append-only.** Ids are never freed or reused. Because ids depend on module-load order, they are not stable across code changes: never persist them (saves, URLs, caches across builds).

#### Memory budget (desktop, `high`, seed 1337)

| Resource | Size | Notes |
| --- | --- | --- |
| Voxel ids (`data`) | 92 MB | Fixed: `6 × 400² × 96` bytes. The dominant cost; tier-independent because generation is |
| Column arrays | ~2.9 MB | `surfaceLayer` Int16 + `plants` Uint8, ×960k columns |
| Generation temporaries | a few MB, transient | River maps (`half`, `surf`, `groundMemo` Int16 ×960k), claim grids, wet/shore distance arrays |
| Chunk meshes | 31 bytes/vertex | ~1,300-2,000 chunks on `high` (radius 22), ~220 on `very-low` (radius 7) |
| Mesher staging | one reusable set | `CHUNK_BUFFERS` grow to the largest chunk seen and stay; no per-chunk garbage |
| Far field | 1 mesh | 1/4 resolution shell, rebuilt only on palette change |

The grid is the floor on every device. A phone that can't allocate ~100 MB of typed arrays fails at generation with a `RangeError`, which the boot screen reports with the `?tier=low` hint. Streaming radius, not the world, is what tiers scale.

#### Why chunks of 16 × 16 columns

A chunk is one face patch, full height (96 layers), so its mesh never needs vertical paging and every column is meshed whole. 16 keeps a typical chunk well under the 65,535-vertex limit for 16-bit indices, makes one chunk a 2-5 ms build on desktop (fine-grained enough for a per-frame budget), and divides the 400-column face nearly evenly (25 chunks, the last one 0 columns short). Larger chunks halve draw calls but make each build a frame-budget problem; smaller ones double the scan, the draw calls and the per-mesh overhead.

#### Adding a block

1. Define it with `registerBlock('NAME', { top, side, bottom, tint, ...flags })` at the top level of the feature module that places it; export it if other modules place it too.
2. Pick its look with flags rather than code where possible: `groundMat` (terrain materials), `rockStyle` (natural stone), `barkStyle` (trunks), `pattern` (planks, cactus...), `sway` (foliage). See [Shading flags](#shading-flags).
3. Place it from a generation pass with `grid.set`. If it should be drawn as a sprite (ground cover), use `grid.setPlant` and add a case in the vegetation layer's `drawPlant` instead.
4. If it is palette-driven, give it zeroed colours and add it to `setVoxelPalette`.
5. Check the behaviour flags gameplay reads: `isSolid` (not air, not water) decides collision and face culling; `groundColumnTop` skips `sway` (unless `solid`), `isTrunk` and `isWater`.

---

## 3. World assembly (`world/world.ts`)

`buildSphereWorld(seed, scene, onProgress, opts)` is async and yields to the browser between steps (`setTimeout 0`) so the boot label paints. `generateSphereTerrain` is async for the same reason: it reports `(p, stage)` and yields after each stage label, so its sub-steps actually appear on screen.

**Boot never freezes the page.** The terrain column fill yields every 40 rows, the scatter pass once per face, and river carving (`carveFreshWater`, async) whenever 40 ms have passed, so the bar paints and the tab is never flagged as hung. The longest stretch without a yield is about 80 ms on desktop (it was ~2 s inside river carving before the bank search was memoised and given yields). Only the *near* view (`NEAR_FILL = 9` chunks, about 250 units) is meshed before entry, in 24 ms slices with a paint between them (`streaming.pendingNear` / `fillNearSlice`). Everything farther streams in on the normal per-frame budget after entry, inside the fog. A full-radius synchronous fill used to mesh 1,400-2,200 chunks first. Teleports and palette rebuilds use `fillNear`, which builds only the `NEAR_SYNC = 3`-chunk core synchronously (about 2 ms) and lets the rest of the `NEAR_FILL` disc stream back on a raised budget (section 5). Before the first frame `main.ts` awaits `renderer.compileAsync(scene, camera)` (the 'preparing shaders' step). Otherwise the big voxel shader and its shadow, depth and edge variants compiled synchronously on the first render, which was seconds of frozen screen on Mali and Adreno. In a headless software-rendered test, boot-to-ready went from 20 s to 8 s.

Boot labels are numbered from `BOOT_STEPS` in `main.ts` ("Step i of n: label"); `setProgress` looks each label up in that list, so a new stage only needs its label added there, in order. `opts` carries tier-derived `streamRadius`, `grassDensity`, `groundDetail`, `shoreFoam`, `edges`, `buildBudgetMs`, `tier`.

| Progress | Label | Work |
| --- | --- | --- |
| 0.01 -> 0.43 | sculpting the planet | `generateSphereTerrain` column fill (progress per 40 rows of `v`) |
| 0.43 | carving rivers & lakes | `carveFreshWater` (section 4a) |
| 0.54 | growing forests | Scatter pass: trees, bushes, cacti, ground cover |
| 0.72 | placing landmarks | `buildSphereLandmarks(grid, makeRng(seed ^ 0x4c2e9a1f))` |
| 0.73 -> 0.90 | building terrain meshes | `createSphereChunkStreamer(grid, { loadRadius, edges, buildBudgetMs })`; vegetation created with seed `seed ^ 0x3b1e7f`, wind amplitude 0.1, registered via `streaming.setListener`; the `NEAR_FILL` disc is built in 24 ms slices (`fillNearSlice`) with a paint between |
| 0.90 | adding ocean | `bakeShoreMap` (skipped on `very-low`) then `createSphereWater` |
| 1.0 | ready | |

The result (`SphereWorld`) is `{ grid, streaming, group, spawnDir, animated, sphereWater, landmarks, wet, veg }`. `wet` is the distance-to-water map (`world/distance-maps.ts` `bakeWetMap`, baked after landmarks and before the streamer so vegetation can use it); `veg` is exposed so `main.ts` can hand its `bloomAt`/`lushAt` fields to the critters. `animated` holds the vegetation object, whose `update(dt)` advances the wind clock (main.ts calls it every frame). `spawnDir` is the unit direction of the spawn column returned by terrain generation.

Seed handling (`main.ts`): `?seed=<word>` overrides the default `currentSeedWord`; `hashSeedWord` (31-multiplier hash, modulo 100000) gives the numeric `SEED`; `pushSeedUrl` writes the word back with `history.replaceState`. The settings panel's seed field and `genSeedWord` use `pushSeedUrl` then reload.

---

## 4. Terrain generation (`world/terrain.ts`, `world/trees.ts`, `world/plants.ts`)

`terrain.ts` owns elevation, column fill and the scatter pass. Tree blocks, zones and builders live in `trees.ts`; ground-cover blocks, the `GROUND` table and the bush/cactus/dead-trunk builders live in `plants.ts`. `plants.ts` imports `DEADWOOD` and `Zone` from `trees.ts`, never the reverse; `terrain.ts` re-exports `PLANT` for `vegetation.ts`. Block ids are auto-assigned in module-load order (`trees.ts` before `plants.ts`), so they are not stable across refactors and must never be persisted.

`generateSphereTerrain(seed, onProgress)` resolves to `{ grid, spawn }` (async; see section 3). Two `Noise3` (Perlin) instances are used: `noise = Noise3(seed)` and `noise2 = Noise3(seed + 101)`. Tree/plant scattering uses `makeRng(seed ^ 0x7ace31)`, consumed in face -> v -> u order, so layout is deterministic for a given seed.

### Elevation

`elevationAt(noise, noise2, x, y, z)` samples a unit-sphere direction:

1. Domain warp: `w = 0.25`, warp frequency `q = 1.6*0.8`; each axis is displaced by `noise2` sampled at offset lattice positions.
2. `base = noise.fbm(warped * 1.6, 5 octaves, lacunarity 2, gain 0.5) * 1.1`
3. `hills = noise.get(warped * 1.6*3.1 + 9) * 0.06`
4. A mountain mask multiplies a ridged term `ridged^2` (`ridged = max(0, 1 - |2*noise2.fbm(warped*1.6*1.5)|)`). The mask is `mm = max(mm0, mm1 x MOUNTAIN_SCATTER)`: `mm0 = smoothstep(-0.1, 0.35, noise2(warped * 1.6*0.6 + 7))` gives the few large ranges; `mm1 = smoothstep(MOUNTAIN_EDGE, MOUNTAIN_EDGE + 0.3, noise(warped * 1.6*1.7 + offset)) x smoothstep(0, 0.12, base)` is a finer mask that scatters smaller ranges between them, on land only (so it raises inland massifs, not new islands). `MOUNTAIN_EDGE = 0.05` (lower = more ranges), `MOUNTAIN_SCATTER = 0.85` (strength relative to the main ranges). Over seeds 1337 and 42 this took separate ranges (15+ layers above sea, at least 8 sampled columns) from about 44 to about 70, and mountain land from 17-20% to 22-27%, with peaks unchanged at 36-37.
5. **Ridges.** `ridged` is sampled at `RIDGE_FREQ = 2.2` x the base frequency (was 1.5), so each range carries more, narrower ridges. `crest = ridged ^ RIDGE_SHARP` (`2.4`, was 2) narrows them into knife-edge crests with steep flanks; a finer ridged octave `spur` adds saw-tooth peaks along them (`x (1 + RIDGE_SPUR x spur^2)`, `RIDGE_SPUR = 0.3`); a ravine noise cuts gullies down the faces (`- RIDGE_RAVINE x ravine x ridged`, `RIDGE_RAVINE = 0.15`). `peak` is that sum, and `e = base + hills + 0.8 x mm x max(0, peak) x RIDGE_GAIN - 0.05` with `RIDGE_GAIN = 0.8`. Negative values are halved (`e < 0 ? e*0.5 : e`) so the sea floor is shallower than the land is high. Measured over seeds 1337 and 42 against the old rounded ridges: distinct summits rose from about 700 to about 1,150, the mean height step between neighbouring mountain columns from 1.1-1.2 to 1.6-1.7 layers, mountain columns with a cliff (a drop of 4+ layers) beside them from ~4% to 8-9%, and the highest peaks from 36-37 to 42-44 layers above sea. A first, sharper setting (`RIDGE_SHARP = 3.2`, `RIDGE_SPUR = 0.55`, `RIDGE_RAVINE = 0.35`) was about 20% steeper still (mean step 2.0-2.1) and was eased back; `RIDGE_SHARP` and the two detail terms are the steepness controls, while `RIDGE_GAIN` mostly sets peak height and mountain coverage.

### Terracing

```
relief(e) = e > RELIEF_KNEE ? RELIEF_KNEE + (e - RELIEF_KNEE) * RELIEF_GAIN : e
terraced = TERRACE_STEP * round(relief(e) * AMPLITUDE / TERRACE_STEP)
surfaceLayer = clamp(SEA_LAYER + terraced, 1, SHELL_DEPTH - 10)
```

with `TERRACE_STEP = 2`, `AMPLITUDE = 24`, `SEA_LAYER = 11`, `RELIEF_KNEE = 0.2` (about 5 layers above sea) and `RELIEF_GAIN = 1.6`. Relief leaves coasts and lowlands where the zones, deserts and rivers are tuned, and makes hills and mountains climb 1.6x faster. On seed 1337 the median land height is 6 layers above sea (unchanged from no relief), the 90th percentile 18 (was 14), the 99th 28 (was 20) and the highest peak 36 (was 26). The gain was first 1.8 and then cut to 1.6, about 10% off the high ground, because some peaks stood too tall. The upper zone bands in `zoneOf` were widened to match (see Altitude-zoned trees); raise `RELIEF_GAIN` and those bands together. Land is a column with `surfaceLayer > SEA_LAYER`. Terraces are two layers tall, which is why the player's `MAX_STEP` and the dog's `maxUp` are tuned to 2.

### Column fill

For every column, layers `0..surfaceLayer`:

| Condition | Block |
| --- | --- |
| Not land | Top layer `SAND`, below it `STONE` |
| Land, top layer | Desert: `SAND`. Above the snowline (`isSnow`): `SNOW`. Otherwise `selectSurface` |
| Land, top 2 layers below surface | Desert: `SAND` ("dunes are sand to rock"); under snow: rock (`selectRock`), so snowy cliffs show stone; otherwise `SOIL` |
| Land, deeper | `selectRock`: 3D noise at `dir*12` offset by `layer*0.3`; `> 0.2` -> `STONE_PALE`, else `STONE` |

`selectSurface` uses a temperature proxy `temp = 1 - 1.1*dir.y^2 - 1.2*max(e, 0)` (colder near the poles and at altitude): `temp > 0.6` -> `GRASS`; `> -0.05` -> `GRASS_LIGHT`; else `STONE_PALE`. The light-grass cutoff was lowered from 0.2 to -0.05 to grow grassland by ~31% (46.7% to 61.4% of land, over three seeds) at the expense of cold pale rock.

### Desert band

`isDesert(noise, dir, e, surfaceLayer)`: same `temp` formula; false if `surfaceLayer > SEA_LAYER + DESERT_MAX_RISE`; otherwise `temp + noise(dir*9 + 40)*0.08 > DESERT_TEMP`. Constants: `DESERT_TEMP = 0.815`, `DESERT_MAX_RISE = 6`. `DESERT_TEMP` was raised from 0.8 to trim sand cover by ~10% (10.2% to 9.2% of land, measured over three seeds) in favour of grassland. The noise term roughens the boundary so dunes meet grass in tongues. Desert columns are computed only for land.

### Snowline (`isSnow`)

Land at or above the snowline gets a `SNOW` top. The line is `SNOWLINE = 29` layers above sea at the equator, lowered by `SNOWLINE_POLAR = 10 x dir.y^2` toward the poles, with +/-4 layers of noise (`dir x 14`) so snowfields run down the gullies in tongues. On seeds 1337 and 42 snow covers 4-7% of land, all of it on mountains (about a fifth of mountain land): the upper slopes and peaks.

`SNOW` (registered in `trees.ts`) has fixed colours, so it stays snow in every theme, and is not one flat colour. Its top is drawn by the terrain texture (`patTerrain`: lumpy drifts, soft relief, fine grain) between a white `top` and a cool blue-grey `topTint` for drift shadows. Its sides are frost-dusted grey rock, and `fringe: 0.35` drapes a ragged white lip down the top third of every exposed side, so snowy cliffs read as rock with snow on top.

### Scatter pass

After the fill, `carveFreshWater` (section 4a) and `findSpawn` (which rejects water tops), a second pass visits every column and rolls `treeRng()` once. The top block of the column decides the branch (only above `SEA_LAYER + 1`):

| Top block | Roll thresholds (cumulative on the single roll) |
| --- | --- |
| Grass (`GRASS`, `GRASS_LIGHT`, `GRASS_DEEP`) | Cumulative bands set by the zone: `treeP x grove` zone tree; then `DEAD_TRUNK_P` dead trunk (only at rise `>= DEAD_TRUNK_MIN_RISE (3)`); then `GROUND[zone].bush x (1 + EDGE_BUSH x edge)` bush from the zone's `bushes`; then `.fern` fern (60% `FERN`); then `.tall x (1 + EDGE_TALL x edge)` plant from the zone's `talls` |
| Stone (`STONE`, `STONE_PALE`) | `onRockP` = 0.005 in highland, 0.0025 in treeline and lower: conifer tree (zone clamped to highland/treeline); next `DEAD_TRUNK_P*1.5` dead trunk; `< 0.018` scrub bush; `< 0.03` fern in the rock clefts (60% `FERN`); `< 0.1` moss or lichen: moss share 70% low down, 40% in the highland, 15% at the treeline (pale lichen takes over with height) |
| Snow (`SNOW`) | Nothing grows. The vegetation layer treats snow as bare stone (`STONE_IDS` in `rocks.ts`), so snowfields get boulders and pebbles only |
| Sand (desert) | `< CACTUS_P (0.006)` cactus; next 0.012 `SCRUB_DRY` plant |
| Waterline (`SEA_LAYER-1 <= top <= SEA_LAYER+2`, not a water top) | `< 0.08` `REED`; `< 0.13` `FERN` plant |

The thresholds are cumulative on one roll (a running total `t` adds each band), so outcomes are mutually exclusive and every band keeps its full width in every zone. Columns topped by fresh water match no branch, so channels stay free of plants.

**Groves and forest edges.** `grove = clamp(1 + 3 x groveNoise(dir x 6), 0, 2.5)` scales tree density, so woods are dense, clearings empty and the land between them thins out. That thinning band is a thicket: `edge = max(0, 1 - |grove - EDGE_PEAK| / EDGE_WIDTH)` (`EDGE_PEAK = 0.7`, `EDGE_WIDTH = 0.6`) peaks there and boosts bushes up to 5x (`EDGE_BUSH = 4`) and tall shrubs up to 3x (`EDGE_TALL = 2`), in each zone's own bush colours.

#### Ground cover by altitude (`GROUND`)

| Zone | bush | fern | tall | Bush blocks | Tall plants |
| --- | --- | --- | --- | --- | --- |
| coast | 0.015 | 0.03 | 0.03 | cream, rose | `GRASS_TALL` |
| lowland | 0.035 | 0.03 | 0.02 | `BUSH_PALETTE` | `GRASS_TALL`, `SHRUB_TALL` |
| midland | 0.03 | 0.015 | 0.02 | mauve, cream, scrub | `SHRUB_TALL` |
| highland | 0.016 | 0.03 | 0.06 | scrub (×2), mauve | `MOSS_THICK` (×2), `SHRUB_TALL` |
| treeline | 0.01 | 0.02 | 0.08 | scrub | `MOSS_THICK` (×2), `LICHEN_PALE` |

The high zones trade trees for ground cover: moss, ferns and lichen among the rocks, with tree density halved (see Altitude-zoned trees).

Tree placement writes voxels via local `set()` helpers that refuse cells outside `[1, FACE_RES-2]` in `u/v`, above `SHELL_DEPTH`, or already occupied.

### Ground cover as `plants`

`plantSingle(grid, face, u, v, surfaceLayer, block)` records the block id in `grid.plants` if the cell above the surface is empty. It does not create a voxel: ferns, tall grass, reeds, moss, lichen, tall shrub and dry scrub are drawn later as blade/sprite geometry by `world/vegetation.ts`. They are non-solid, so they never block movement or pathing. The exported `PLANT` object (`FERN, FERN_RED, MOSS_THICK, LICHEN_PALE, SHRUB_TALL, GRASS_TALL, REED, SCRUB_DRY`) maps names to registered block ids; vegetation switches on those ids.

Ground-cover and shrub blocks are registered at module load with `registerBlock` (ids 60..250, auto-assigned). Bushes (`BUSH_ROSE/MAUVE/CREAM`, `SCRUB`) are real voxels: `plantSphereBush` fills a mound of half-width `w` (2 with p 0.3, else 1 with p 0.7 of the remainder, else 0), 1 to 3 high, and only on flat ground (column top within +/-1 of the surface layer).

### Cacti (`plantCactus`)

Blocks: `CACTUS` (`PATTERN.CACTUS`, ribbed), `CACTUS_CROWN` (pale woolly tip), `CACTUS_FLOWER` / `CACTUS_FLOWER_PINK`, `CACTUS_FRUIT`; all `isTrunk` (solid obstacles for the dog; the walker blocks on `PATTERN.CACTUS`, see section 14). Kinds, picked from `[saguaro x3, barrel x2, pear x2, organ]`, each only on level ground:

| Kind | Shape |
| --- | --- |
| saguaro | Column 5-11 high, 2x2 for the lower third when >= 8 tall; a crown (flower 30%) on top. 1 to `min(4, height-4)` arms leave at staggered heights, run out 1-2 (clearing the thick base), turn up 2+ blocks and end in a crown |
| barrel | Plus-shaped body (centre plus four sides one layer shorter) so it bulges and rounds over; a ring of yellow or pink flowers on the rim and crown |
| pear | 3-6 flat paddles (2 wide, 2 tall, 1 thick); each grows from a top corner of the last, turned 90 degrees, so the clump zig-zags; red fruit on the rims |
| organ | A shared low base with 4-7 slim stems of 3-7, some leaning outward partway up, each with a crown |

### Dead trunks (`plantDeadTrunk`)

Block `DEADWOOD` (`PATTERN.BARK`, `isTrunk`), weathered grey-brown. 20% are stumps (1-2 high, half of those with a fallen section 2-3 long lying beside them on same-height ground). Otherwise a 3-9 high column; 25% lean (the upper part steps one block sideways, with a joint block at the bend); 1-3 short branch stubs for height >= 5 (0-1 otherwise), 1 block long or 2 with p 0.35. Constants: `DEAD_TRUNK_P = 0.0012`, `DEAD_TRUNK_MIN_RISE = 3`.

### Altitude-zoned trees

`rise = surfaceLayer - SEA_LAYER` (plus +/-4 layers of `zoneNoise` jitter in the scatter pass, so zone edges do not follow contours). `zoneOf(rise)`: `<=3` coast, `<=7` lowland, `<=14` midland, `<=21` highland, else treeline. The midland and highland bands were widened from 11 and 15 when terrain relief was added. On seed 1337 land splits coast 19%, lowland 26%, midland 31%, highland 14%, treeline 10%.

| Zone | rise | `treeP` | Species mix (weights) | Size range |
| --- | --- | --- | --- | --- |
| coast | 2-3 | 0.011 | palm 5, broadleaf 3, mangrove 2, willow 1, dragon 1 | 0.35-0.85 |
| lowland | 4-7 | 0.022 | broadleaf 6, emergent 3, oak 3, cherry 2, acacia 1, baobab 1, willow 1, palm 1, jacaranda 1, maple 1 | 0.2-1.0 |
| midland | 8-14 | 0.02 | broadleaf 4, oak 4, birch 3, fir 3, maple 3, pine 2, aspen 2, cypress 1, spruce 1, cherry 1 | 0.2-0.95 |
| highland | 15-21 | 0.009 | fir 5, spruce 4, pine 3, birch 2, redwood 2, aspen 2, juniper 1 | 0.3-1.0 |
| treeline | 22+ | 0.003 | krummholz 6, juniper 3, spruce 1 | 0.15-0.5 |

Lowland and midland carry the higher `treeP` so they read as continuous woodland; highland and treeline were halved so high ground opens out into rock, moss and fern; each mix leans toward the trees that close a canopy (broadleaf and oak low, mixed deciduous and conifer mid, conifers high). The `stand` field still makes one species of the mix dominate locally (x4 weight), and the wet map pulls willow, mangrove and cypress to the banks and acacia and baobab away from them.

`plantZoneTree` picks a species with `weightedPick` and a continuous `size` from the zone range, then builds:

| Species | Construction |
| --- | --- |
| broadleaf | Delegates to `plantSphereTree(..., leaves, size)`. 12% of trees add the `flowering` role to the pool. Form chosen by `pickTreeForm(size)`: size > 0.72 -> stack/round/broad/weeping/twin/palm/umbrella/layered; > 0.55 -> round/spire/twin/stack/broad/umbrella/tall; else round/spire/stack/nub/tall/layered. Each form has `large` (size >= 0.72), `unit == 2` (size >= 0.42) and small variants built from `fill` boxes; trunk is `TRUNK` (55%) or `TRUNK_PALE`; 62% are two-tone (leaf plus the next leaf block in the list) |
| palm | Slim `TRUNK_PALE` column `6 + size*7` high, bending one way every third layer above 45% height with joint blocks, topped by drooping fronds in eight directions, length `2 + size*3` |
| emergent | Rainforest giant: `TRUNK` `11 + size*9` high, 2x2 when size > 0.55, buttress blocks at the foot, three stacked leaf discs and a lower side tier at 60% height |
| birch | `BIRCH` block (pale bark, bark pattern) `5 + size*6` high, open crown of discs (radius 1, or 2 if size > 0.5) in the `birch` roles, from 55% height up |
| fir / spruce | `TRUNK` column; leaf discs shrinking to a point. Fir: `8 + size*10` high, narrower (max radius ~2), bare 2 layers at the base, alternate layers skipped below 85% height. Spruce: `6 + size*7`, wider (~3), denser |
| krummholz | 2 + size*3 high `TRUNK`, leaf column with a one-to-two-block "flag" swept downwind in one random direction |
| mangrove, oak, acacia, willow, baobab, pine, cypress, juniper | Named species ported from voxel-world. `FORM_SPECIES` gives each a leaf role (`broad` or `conifer`), and `plantSphereTree` builds it as a forced form. Trunk height comes from `FORM_TRUNK` (`[min, + size x extra]`); the baobab trunk is 2x2 (3x3 at size >= 0.6), a large oak's 2x2. Signatures: mangrove stilt roots; oak broad heavy crown; acacia forked limbs under a flat crown; willow strands hanging from the rim; baobab stubby branch tips; pine whorls under a flat crown; cypress narrow column; juniper twisted limb with lopsided pads |

**Porting flat-world trees.** voxel-world's `plantTree(x, y, z)` offsets map to the planet's face-local `(du, dl, dv)`: `set(du, dl, dv, id)` writes at `(u + du, v + dv, surfaceLayer + 1 + dl)`, so `dl` is radial. `fill(ou, oy, ov, su, sy, sv, id)` places a box relative to the canopy base (`bare`); the original's `canopyY + k` becomes `bare + k`. Both helpers refuse occupied cells, cells outside `[1, FACE_RES-2]` and layers past `SHELL_DEPTH`.

After the canopy, every form not in `NO_TUFTS` (spire, palm, pine, cypress, willow, layered: silhouettes the tufts would blur) gets 2-9 random 1x1 or 2x2 leaf tufts across the crown height to break up the box outline.

`disc()` fills a clipped-corner diamond of Chebyshev radius `r` (cells with `|du|+|dv| > r + floor(r/2)` are skipped) with optional ragged-edge dropout.

### Leaf roles (`LEAF_ROLE`)

Foliage blocks `LEAF_PINK, LEAF_BLUSH, LEAF_LILAC, LEAF_CREAM, LEAF_MINT, LEAF_ROSE` are slot indices 0-5 of the active palette's `foliage` array (see section 10). Terrain picks by role, not by name, so every theme keeps the altitude logic in its own colours:

| Role | Slots |
| --- | --- |
| `broad` | 0, 1, 4, 4 (green weighted double) |
| `flowering` | 2 |
| `conifer` | 5, 4, 5 |
| `birch` | 1, 3 |

### 4a. Fresh water (`world/rivers.ts`)

`async carveFreshWater(grid, seaLayer, seed)` runs after the column fill and before the scatter pass. It yields to the browser whenever 40 ms have passed (pure scheduling: the RNG stream and the result are unchanged), and memoises `groundColumnTop` per column for the bank search, which reads the grid ~50 times per channel column before phase 5 first writes it. It is voxel-world's river carve adapted to the sphere: every neighbour lookup goes through `step(f, u, v, du, dv)`, which crosses face seams with `crossFaceUV`, so a river or lake straddling a seam carves on both sides.

1. **Channels.** `half: Map<columnKey, weight>` records each channel column with a depth weight (1 at the centre, ~0 at the rim), max-merged so the wider reach wins where streams join.
2. **Rivers and streams** (`RIVERS = 180`). Each source is the highest of four random columns on one face, and must be grass or snow (snowmelt) at least 5 layers above the sea. Each traces downhill by steepest descent over the 8 neighbours, scored `height - preferred heading x inertia + jitter x 0.3`. Every river draws its own character so no two look alike: `maxW` (25% stay streams at 1.2-2 columns, the rest widen to 2.4-4.6), `grow` (0.015-0.035 columns of width per step), `inertia` (0.45-0.8), and a meander: the preferred heading is the current one rotated by `swing x sin(len x bendF + phase)` (`swing` 0.7-1.5 rad, wavelength 2pi x 10-26 columns), so traces swing in S-bends. Width grows downstream from 0.6 to `maxW`, wobbling +/-20% along the length. A trace (at most 1600 steps) ends at the sea; after `flatMax` (8-16) consecutive uphill-everywhere steps (a pit); or when it has no unvisited neighbour (boxed in by its own loops). The last two become lake seeds. On seed 1337 about two thirds of rivers reach the sea and the median length is about 80-95 columns: rivers are short because the land between ridge and coast is short. The heading resets when the trace crosses onto another face, because each face has its own u/v frame.
3. **Lakes and ponds** (`LAKES = 650`). Seeds are spread round-robin over the six faces, on gentle grass ground (no point 3 columns away differs by more than 2 layers), at least `MIN_GAP = 12` columns from another seed on that face. 60% are ponds (radius 1.6-3.2 plus one extra disc); the rest are lakes (radius 4-8, four overlapping discs for a lumpy outline). River pits add lakes too.
4. **Water surface: the "never above ground" rule.** For each channel column above the sea, the surface is `min(own height, lowest dry ground within BANK_R = 3) - 1`. Every dry neighbour counts as a bank, low beaches included. A relaxation then runs to a fixed point: no surface may exceed a neighbour's surface + 1 or a dry 4-neighbour's ground, and a neighbour whose water is the sea (surface at or below sea level, or a channel column already in the sea) caps it at sea level. That last rule is what stops a one-layer water ledge hanging over open sea floor at river mouths.
5. **Carve and fill.** The bed is cut to `surface - depth` (depth 1 at the rim, up to `RIVER_DEPTH = 3` at the centre), clearing everything above it including trees, and laid with `SAND`. `RIVER_WATER` fills from `max(bed + 1, sea + 1)` up to the surface; at or below sea level the sea sphere is the water.
6. **Puddle cleanup.** Connected water bodies under `MIN_BODY = 4` columns (strays the relaxation leaves) are drained; their hollow stays as a dip. The flood fill always completes the whole body, so part of a large lake is never mistaken for a puddle.

`RIVER_WATER` is a registered block with `isWater: true`: non-solid for the mesher; the player wades to the bed through `groundColumnTop`; the dog's pathfinder treats it as impassable, like the sea. A typical seed yields ~38k water columns across all six faces. `scripts/check-rivers.ts` asserts no water column's top is above any dry 4-neighbour's ground.

**Rendering.** The mesher emits a water block's faces only where they meet air: the surface, plus side faces where a reach steps down a layer or ends. Faces against other water or solid ground, and bottoms, are skipped, so a channel never draws stacked internal walls and a step-down never reads as a floating sheet. Water quads carry `patternPacked = 16`; the fragment shader treats `vDataV.y > 15.5` as fresh water (no terrain or foliage detail; drifting three-plane ripples toward the block tint, timed by `uWindTime`), and the vertex sway test is `8 <= aData.y < 15.5`, so water never sways.

### Spawn

`findSpawn` scans face 0 starting at `(160, 160)` stepping 4 columns across 200 attempts for a column with `columnTop > SEA_LAYER + 2` whose top is not water, falling back to `(0, 200, 200)`.

---

## 5. Chunk streaming and meshing (`core/voxel.ts`)

### Mesher

`meshSphereFaceRegion(grid, face, u0, v0, u1, v1, solid, glow, edgeMap, uHalo)` emits one quad per visible voxel face (face-culled against `isSolidGlobal`, so cross-seam neighbours cull correctly). There is no greedy merging; per-vertex ambient occlusion makes merged quads impractical. The mesher scans a `uHalo = 1` column margin around the chunk (so edge outlines see neighbouring chunks) but only emits geometry for columns inside the chunk.

Per face it computes:

- Corner positions: cube-space point projected to the unit sphere then scaled to `PLANET_RADIUS + layerCorner`.
- Normals: top = radial direction of the column centre, bottom = its negation, sides = the cube face's constant tangents (+/-`tu`, +/-`tv`). Note the side normals are the *cube face* tangents, which diverge from the true sideways direction by up to ~35 degrees near a face's edges; the shader therefore reconstructs the geometric normal (below).
- AO per vertex: 3-neighbour test (`aoOf`): both edge neighbours solid -> 0, else `(3 - count)/3`. The quad diagonal is flipped so the AO gradient does not crease the wrong way.
- Attributes: `aData = (ao, patternPacked, fringe, localV)`, plus `aTint`, `aFringe`, `aUv` (integral world-space block units).
- `patternPacked = pattern | (block.sway ? 8 : 0)`, or 16 for `isWater` blocks; emissive blocks go to the `glow` buffer.
- Water blocks emit only faces that meet air (never the bottom, never against other water); see section 4a.
- Edge entries for the outline system (convex/concave masks from the 4 in-plane neighbours).

**Buried voxels are skipped up front.** Most voxels a chunk visits are rock under the surface. Before any per-face work, an interior voxel whose six neighbours are all *opaque* (`_opaque[id]`: solid, not water, not solid-sway foliage; rebuilt per call because `registerBlock` can add ids) is skipped with six direct array reads. Such a voxel emits no faces and no edges in the full path either, so the output is byte-identical; median chunk build time roughly halved.

**`MeshBuffer`: reusable staging in GPU formats.** Vertices are written straight into growable typed arrays in their final formats (31 bytes per vertex, 84 if everything were float): `position` Float32x3, `normal` Int8x3 normalized, `color/aTint/aFringe` Uint8x3 normalized, `aUv` Int16x2, `aData` Float32x4; indices Uint32 while staging, emitted as Uint16 when a chunk has <= 65535 vertices. The chunk mesher reuses one set of buffers for every chunk (`CHUNK_BUFFERS`, `reset()`): capacity grows by doubling and is never released, and `toGeometry()` copies out exactly `count` vertices with `slice()`. Previously each chunk built eight plain JS arrays with ~100k `push` calls and copied them, about a megabyte of short-lived garbage per chunk, which surfaced as GC pauses on phones while streaming. Winding is reversed because the (u, layer, v) -> axes mapping has determinant -1.

### Streamer

`createSphereChunkStreamer(grid, { loadRadius, edges, buildBudgetMs })` returns `{ meshes, loadRadius, fadeBand, loadedCount, pendingCount, setListener, setLoadRadius, update, fillNear, pendingNear, fillNearSlice, tick, rebuildAll, dispose }`.

**Vegetation radius.** The listener (vegetation: grass, plants, rocks) hears only about chunks within `LISTEN_RADIUS = 16` (~470 units), with `LISTEN_MARGIN = 1.5` hysteresis (`ChunkRecord.listened`, `setListened`), however far the terrain streams. Chunks crossing *into* the radius on a rescan are queued (`listenQueue`) and announced inside `update()`'s budget, at least one per frame: announcing them inside `scan()` built a dozen patches at once, a 10-14 ms spike outside any budget (walking at radius 28: worst frame 13.7 -> 6.6 ms). Leaving is immediate (a release is cheap). Beyond it blades and pebbles are sub-pixel and in haze. Vegetation was over a third of the streamed GPU memory at radius 22; capped, it stays ~120 MB at any radius, which pays for most of the larger high/mid radii (high r28: terrain 576 MB + veg 120 MB, versus 422 + 176 at r22).

**Bookkeeping.** Each chunk has an integer id `chunkId(face, ci, ck) = (face * 25 + ci) * 25 + ck`, which is also its index into `chunkDirs` (the 3,750 precomputed centre directions), so a scan does no key building. Loaded chunks are `Map<number, ChunkRecord>`; a `ChunkRecord` holds `face, ci, ck`, its `solid / glow / edges` meshes (any may be null), `hasEdges` and `detailed`. The scan marks kept chunks in a generation-stamped `Uint32Array` instead of allocating a `Set` each time. A rescan costs about 0.7 ms (it was ~49 ms with string keys) and happens every third of a chunk of movement.

| Constant | Value | Role |
| --- | --- | --- |
| `CHUNK_ANGLE` | `CHUNK*2/FACE_RES` = 0.08 rad | Angle of one chunk at a face centre (~28 units at the surface) |
| load radius | `opts.loadRadius` (tier `streamRadius`); runtime value clamped to `[3, max]` by `setLoadRadius` | Great-circle radius in chunks |
| `UNLOAD_MARGIN` | 1.5 chunks | Hysteresis: unload only past `radius + 1.5` |
| `RESCAN_ANGLE` | `CHUNK_ANGLE / 3` | Rescan the 3,750 precomputed chunk directions only after the viewer has moved this far (or on `forceScan`) |
| `buildBudgetMs` | tier: 5 / 3 / 4 / 3 / 2 ms (`BUILD_BUDGET_MS = 4` default) | Main-thread meshing budget per `update`. **Predictive**: `avgChunkMs` is a running mean of one build, and the loop stops when the next build would likely overrun. A chunk that alone exceeds the budget still builds after `STARVE_FRAMES = 3` frames, so streaming never stalls |
| `NEAR_SYNC` | 3 chunks | Built synchronously by `fillNear` (teleport, palette rebuild): the ground underfoot |
| `BURST_BUDGET_MS` | 10 | Per-frame budget after `fillNear` until the `NEAR_FILL` disc is back (`burstMinDot`) |
| `FADE_BAND` | 0.28 | Outer fraction of the radius that dither-fades with distance |
| `DETAIL_RADIUS` | 7 chunks | Within this: outlines visible and chunk casts shadows. Beyond: both off (`setDetail`) |
| `NEAR_FILL` | 9 chunks | Radius meshed before entry at boot (in sliced, painted steps), and refilled on burst budget after teleport/rebuild |

**Outline edges are built only where they are drawn.** Edge collection was about 40% of chunk build time. The streamer now takes `edges` (the tier's `edgeMask`, so only `high`) and builds edges only for chunks inside `DETAIL_RADIUS`. When a chunk built far, without edges, comes near, the scan unloads it and re-queues it, and the normal budgeted build re-meshes it with edges. The mesher skips the convex and concave mask work entirely when `edgeMap` is null.

`scan(playerDir)` classifies each chunk by `dot(chunkDir, playerDir)` against `loadCos`, `unloadCos`, `detailCos`, builds a load queue sorted closest-first (popped from the end), flips detail on already-loaded chunks as the viewer moves, and unloads chunks outside the unload cone. `update(playerDir, budgetMs)` rescans if needed, then builds queued chunks under the predictive budget above. `budgetMs = Infinity` (tests and tools) builds everything at once and skips the fade-in. Measured on desktop: per-frame build p99 went from 18 ms to 4-7 ms, and a full fill from 8.2 s to 3.2 s.

Streaming centre is the walking `controller.dir`, or the drone/fly `dir` while airborne (`main.ts`).

`setCos` also sets the shader uniforms `uFadeFar = radius * CHUNK_ANGLE * (PLANET_RADIUS + 14)` and `uFadeNear = radius * (1 - FADE_BAND) * CHUNK_ANGLE * (PLANET_RADIUS + 14)` (arc length in world units, measured from the camera in the fragment shader).

New chunks fade in: `lodAlpha` goes 0 -> 1 at `dt * 3` per second (`tick`), applied per mesh in `onBeforeRender` through `uLodAlpha`.

### `ChunkListener`

```ts
interface ChunkListener {
  chunkLoaded(face, u0, v0): void;    // u0 = ci*CHUNK, v0 = ck*CHUNK
  chunkUnloaded(face, u0, v0): void;
}
```

Only the vegetation layer registers. `setListener` immediately replays `chunkLoaded` for chunks already loaded.

### `rebuildAll(playerDir)`

Unloads every chunk (firing `chunkUnloaded`, which frees vegetation patches), forces a rescan and calls `fillNear`: the ground underfoot at once, the rest over the next frames. Needed after a palette switch because block colours are baked into vertex attributes.

---

## 6. Voxel material shader (`core/voxel.ts`)

`makeVoxelMaterial()` is a `MeshLambertMaterial` (vertex colours, no dithering) patched in `onBeforeCompile` (`customProgramCacheKey` `'VoxelWorld-voxel-v27'`; bump it whenever the shader text changes, with `-fol` appended when `FOLIAGE_DETAIL` is defined). Uniforms live in `material.userData.uniforms` and are updated by `DayNight`, the streamer and main.

### Noise

`vxNoise` (value noise, used about 50 times in the voxel shader, 11-16 calls per terrain fragment) is a **single texture fetch** when `NOISE_TEX` is defined. That is set on every voxel material, including the far field, which shares the near material's uniforms. `voxelNoiseTexture()` builds a 256² R8 random texture once (mulberry32, deterministic): repeating, bilinear, no mipmaps. The fetch samples at `(i + fade(f) + 0.5) / 256` with `fade` the usual smoothstep, so the hardware filter interpolates the four cells with exactly the arithmetic version's weights (same look, period 256 cells). It is about 4-5x cheaper than four hashes and three mixes, and the gain shows most on iGPUs and phones. Without the define the arithmetic `vxNoise` is used.

### Patterns

`PATTERN` ids (`core/blocks.ts`): `NONE 0, BRICK 1, STONE 2, PLANK 3, BARK 4, GRASS 5, TILE 6, CACTUS 7`. The fragment shader takes `pat = mod(aData.y, 8.0)`; bit 3 (value 8) is the sway flag (leaf blocks), and the value 16 marks fresh water (`isFresh`). All eight 3-bit pattern slots are taken, so a new surface type needs a flag value like water's rather than a new `PATTERN` id.

**Fringe-channel flags.** `aData.z` (fringe) is >= 0 for real grass/snow lips, so negative values carry per-block style flags without a new attribute; see [Shading flags](#shading-flags) for the full table. Leaf blocks have no fringe either, so the mesher uses `aFringe.r` on leaf vertices for canopy sway stiffness (below). The grass-fringe code only runs for `fringe > 0.001`, so flags never draw a fringe. Per-pattern functions:

| Function | Used for |
| --- | --- |
| `patBrick`, `patStone`, `patPlank`, `patBark`, `patGrassTop`, `patTile` | Legacy block patterns (flat-colour variants for landmarks, roofs, bridges; bark is the cheap sinusoidal version) |
| `patCactus(uv, base, tint, side)` | `PATTERN.CACTUS` (always on): side faces get 5 vertical ribs per block (light crests, dark grooves via `tint*0.78`) with pale spine dots; tops a radiating-rib crown. Side UVs come from `_trunkUV()` |
| `patTerrain` | Only under `FOLIAGE_DETAIL`, for blocks with no pattern, no sway flag and not water. Aim: textured but soft, so everything is smooth value noise, never cells or hard lines. Per-block tone jitter and tint drift. **Tops:** domain-warped clumpy mottle; patches drifting toward the tint; *soft relief*, the difference of a two-octave height field `_tH` sampled at two slightly offset points (an emboss, x0.8), reading as gentle lumps (turf clods, sand ripples, gravel); fine grain. **Sides:** strata that wander across the face and blend at band edges; grain stretched along the strata; soft relief x0.75; a shallow groove between strata in places. **All faces:** a wide, soft edge darkening plus a faint inner lift, so each cube reads slightly pillowed. Fine detail is scaled by `near = 1 - smoothstep(0.08, 0.35, length(fwidth(uv)))`, so it melts into soft colour with distance instead of shimmering |
| `patFoliage(uv, base, tint, faceLight)` | Only under `FOLIAGE_DETAIL`, for sway-flagged blocks (canopy): domain-warped clump field (lit tops vs shadowed pockets), elongated leaf speckle, hue drift toward the tint, sun-catching highlights on lit faces. Underside UVs are scaled 1.8x. Colour lift after: tops 1.05, sides 1.28, undersides 1.15 |
| `patBarkDetail(uv, base, tint, heightT)` | Bark style 0 (furrowed; oak, broadleaf, emergent, baobab). Only under `FOLIAGE_DETAIL`, trunk (`pat == BARK`) side faces: furrows with a wandering offset, plates broken by wavy noise cracks (not fixed-spacing lines, which stacked into brick courses), worn ridges, moss at the base (`heightT` from radius above `uSeaLevelRadius` over 10 units). The authored bark colour is near black, so it is lifted with `max(base*3.6, (0.16, 0.10, 0.06))` |
| `patBarkPapery` | Bark style 1 (birch): pale, horizontal dark lenticel dashes, rough blotches, peeling slivers |
| `patBarkScaly` | Bark style 2 (pine, fir, spruce, krummholz, juniper, spire/layered forms): irregular domed scales from jittered cellular noise (`_cells`, domain-warped, stretched vertically), dark crevices, an orange flush higher up. Deliberately no rows or grid: a running bond read as brickwork |
| `patBarkRinged` | Bark style 3 (palm): stacked leaf-scar rings, fibrous bands that bulge slightly |
| `patBarkSmooth` | Bark style 4 (cypress, mangrove, willow, acacia): grey-green, faint streaks, mottling, pale lichen, moss at the foot |
| `patBarkEnd` | Same condition, trunk top/bottom faces: growth rings with a bark rim |
| `patGround(uv, col, base, tint, top, side, m)` | Under `FOLIAGE_DETAIL`, layered on `patTerrain` for blocks with a `groundMat` (fringe flag `-(30 + m)`), so materials differ in *texture*, not only colour. **0 grass**: blade flecks, worn bare patches, clover dots in the lowlands, sun-bleached cast toward the uplands (10-26 layers up). A grass block's *sides* use 1, the earth under the turf. **1 soil**: embedded pebbles (cells) and hanging root threads on cliffs, clods on tops. **2 sand**: wind ripples (one world-space direction, warped phase, so they run unbroken across blocks) with heavy-mineral streaks in the troughs; cross-bedded laminae on sides. **3 stone / 4 pale stone**: warped-cell joint cracks, a tone per fracture block, platy cleavage on pale sides, lichen (ochre-green on dark, pale rosettes on pale, gone above ~30 layers), rime frost toward the snowline (18-30 layers). **5 snow** (matched by colour, since snow keeps its positive lip fringe): sastrugi ridges, sun-facing crystal glints on tops, ice-glazed rock streaks on sides. **6 path**: compacted gravel. All materials: a damp, cooler band within 2.5 layers of the sea. Fine detail fades with `fwidth`, like `patTerrain` |
| Snow brightness and sun glow | Snow tops: `patGround` lifts them ~20% (`mix(col * 1.2, white, 0.12)`, softer sastrugi) and `SNOW.topTint` / `fringeColor` are paler. After lighting, `SNOW_GLOW_GLSL` adds `uSnowGlow (0.5) x uSnowSun x shadow visibility` in the sun's hue (`uSnowGlowWarm`). `uSnowSun` (keyframed sun intensity / 1.85) and the colour are pushed by `DayNight` from the **clock**, not `sunDir.y`, whose world arc runs ahead of the sky keyframes. Sunlit snow crosses the bloom threshold on bloom tiers (glow), gold-rose alpenglow at sunrise/sunset, nothing at night. `vxSnowGlow` is set by colour detection outside `FOLIAGE_DETAIL`, so every tier and the far field get it |
| `patDeadwood(uv, base, side)` | `DEADWOOD` (ground material 7, applied after the bark branch): bleached silver-grey grain, long splits, weathered grey patches; faint rings and a dark rim on cut ends |
| `patRock(uv, base, tint, top, style)` | The shared natural-stone library (fringe flag `-(10 + style)`, block field `rockStyle`, styles in `ROCK` in `core/blocks.ts`): `MARBLE`, `DARK_MARBLE`, `SLATE`, `SANDSTONE`, `GRANITE`, `BASALT`, `QUARTZITE`. Every style is built from the same layers in different strengths: cloudy body variation, wavy bedding or cleavage on side faces (sandstone broad, slate tight), veins (domain-warped noise ridges at two scales), crystal speckle, two-octave mineral grain, pits or vesicles, and a weathered foot. Veins draw pale when the block's tint is lighter than its base (dark marble, slate), dark otherwise. All smooth noise: no courses or grid |

`FOLIAGE_DETAIL` is a `#define` set on the material by `main.ts` when the tier's `foliageDetail` is true (`voxMat.defines.FOLIAGE_DETAIL = 1`, `needsUpdate`); tiers without it pay nothing and render canopy and terrain as flat colour.

### Shading flags

How a block's definition reaches the fragment shader. The mesher (`meshSphereFaceRegion`, at its `target.quad(...)` call) bakes these per vertex; `FRAG_BODY` decodes them.

| Channel | Value | Meaning | Set from |
| --- | --- | --- | --- |
| `aData.x` | 0..1 | Baked AO (0 dark, 1 open) | 3-neighbour test per corner |
| `aData.y` | `pattern` 0..7 | `PATTERN` id (`mod(y, 8)`) | `block.pattern` / `topPattern` |
| | `+ 8` | Sway: leaves and bushes (canopy shading, wind, double-sided) | `block.sway` |
| | `16` | Fresh water (ripples; no terrain detail; never sways) | `block.isWater` |
| `aData.z` | `>= 0` | Lip fraction draped down side faces in `aFringe` (grass caps, snow) | `block.fringe` |
| | `-2 .. -6` | Bark style `-(2 + barkStyle)`: furrowed, papery, scaly, ringed, smooth | `block.barkStyle` |
| | `-10 .. -16` | Natural stone `-(10 + rockStyle)`: marble .. quartzite (`patRock`) | `block.rockStyle` |
| | `-30 .. -37` | Ground material `-(30 + groundMat)` (`patGround`, 7 = `patDeadwood`) | `block.groundMat` (ignored if the block has a positive `fringe`) |
| `aData.w` | 0..1 | Local height within the block, for the lip | corner layer |
| `aFringe` | rgb | Lip colour; on sway blocks `.r` = sway stiffness from the bark below | `fringeColor` / `SWAY_BY_BARK` |
| `color`, `aTint` | rgb | Face colour (top/side/bottom) and the pattern's second colour | `top/side/bottom`, `tint/topTint` |

Precedence in the mesher: `rockStyle`, then `barkStyle`, then `groundMat`, then `fringe`. To add a new surface look: write a `pat*()` in `FRAG_DECL`, pick a free fringe range (or a new `GROUND_MAT` entry), decode it in `FRAG_BODY`, add the block field to `BlockDef`, and bump the cache key.

### Face classification from derivatives

The fragment shader computes `_geoN = normalize(cross(dFdx(vPosW), dFdy(vPosW)))`, flipped to agree in sign with `vNrmW`, and `_radial = dot(_geoN, normalize(vPosW))`. `isSide = |_radial| < 0.5`, `isTopFace = _radial > 0.5`. This is used instead of the vertex normal because the mesher writes side normals as the cube face's fixed tangents, which on a sphere tilt up to ~35 degrees from true sideways near a face's edge; classifying with them showed end-grain rings on trunk sides and treated cliff sides as tops.

`_trunkUV()` gives trunk-side texture coordinates independent of the mesher's per-face uv axes: x runs around the trunk (`dot(vPosW, normalize(cross(vNrmW, up)))`), y is `length(vPosW)`.

### Shading stack (order in `FRAG_BODY`)

1. Pattern colour (above).
2. Grass fringe: on side faces with `fringe > 0`, a noise-jagged green cap (`aData.z` fraction, `localV` height) mixes in `aFringe`.
3. Macro colour variation: blended 3-plane value noise (`xz`, `xy`, `yz`) at two scales, +/-5% luminance. Three planes are used because `xz` alone smeared into stripes on the planet's flanks.
4. Face shade: top 1.0, bottom 0.78, sides 0.96 / 0.90 depending on whether the face looks toward or away from the sun's bearing projected into the local tangent plane (world X/Z mean nothing on a sphere); plus a sky-facing lift `skyFacing*0.08`, plus `max(N.sun,0)*uSunAmbient` and `(1-max(N.sun,0))*uFillAmbient`.
5. Sun tint (`uSunTint`, mixed by lit fraction x 0.55) and ambient tint (`uAmbientTint`, x 0.18, the night blue shift).
6. Side faces darken slightly near the ground: `0.90 + hRamp*0.10`, `hRamp` over 36 units above `uPlanetRadius`.
7. Baked AO: `ao = mix(1 - uAoStrength, 1, aData.x)`, smoothstepped, then `col *= mix(uAoTint, 1, ao)`. Defaults `uAoStrength = 0.25`, `uAoTint = (0.6, 0.55, 0.5)` (warm-neutral: the earlier lilac pair made every theme look dyed).
8. Waterline ink on side faces (`uWaterMap`, `uWaterInk`, ...). See the note in section 18: `uWaterMap` is never assigned in the current code, so this stroke is inactive.
9. Distance dither (`BAYER_DITHER_GLSL`, run at the top of `main()`): Bayer 4x4 threshold vs `uLodAlpha * (1 - smoothstep(uFadeNear, uFadeFar, distance(vPosW, cameraPosition)))`; below threshold -> `discard`. No blending, so it works in the opaque pass.
10. After lighting, `outgoingLight *= 1 - uShadowDeepen (0.22) x (1 - visibility)` deepens cast shadows, not just their hue, so tree canopies (thin casters that the soft VSM washes out) read dark on the ground. Then a shadow-hue mix: where the sun shadow map reports occlusion, `outgoingLight` is mixed 60% x `uShadowTintStrength (0.82)` toward `mix(lum, light, 0.7) * uShadowHue (0.98, 0.97, 1.03)`. This keeps 70% of the surface's own hue and only leans slightly cool, so shaded canopies do not all collapse to the same lilac.

### Wind sway (vertex)

Vertex shader (`VERT_BODY`): for vertices with `8.0 <= aData.y < 15.5` (leaves, not water) and `uWindStrength > 0`:

```
phase = p.x*0.31 + p.z*0.27
sway  = (sin(uWindTime*1.1 + phase)*0.6 + sin(uWindTime*0.47 + phase*1.9)*0.4) * uWindStrength
heightT = clamp((length(p) - uPlanetRadius) / 28, 0, 1)
windTang = wind3d - radial*dot(wind3d, radial)   // wind projected on the tangent plane, fallback (1,0,0)
p += normalize(windTang) * sway * heightT
```

`wind3d = normalize(vec3(uWindDir.x, 0, uWindDir.y))`.

**Per-tree stiffness.** At mesh time, each leaf face's column is walked down (at most 12 layers) to the first trunk block. Its `barkStyle` gives a sway value (`SWAY_BY_BARK`: scaly conifers 0.18, furrowed 0.5, ringed palm 0.75, papery birch 0.8, smooth willow/mangrove/cypress 0.9; 0.55 with no trunk below), written into `aFringe.r` on that leaf's vertices. The shader maps it to amplitude `mix(0.35, 1.6, r)` and rate `mix(0.85, 1.25, r)`, so pines barely move and willows flutter. There is no per-frame cost. `main.ts` drives `uWindTime`, `uWindDir` (slowly rotating, `windAngle += dt*0.04*(sin(windTime*0.11)*0.5+0.5)`) and `uWindStrength = _windBase * gust` where `gust = 0.5 + 0.3 sin(0.7t) + 0.2 sin(1.3t)`. `_windBase` is the stored slider value (default 0.4), read once at startup from `localStorage['VoxelWorld.settings'].windStrength`. Wind is skipped on the `very-low` tier and when `_windBase == 0`. The vegetation shader uses the same wind direction/time idea but its own uniforms (section 7).

### Outlines and glow

- Edge outlines: `LineSegments2` runs built from edge entries, merged into long runs (`mergeEdgeRuns`) with dark/light ink chosen by face luminance (`LIGHT_FACE_LUMA = 0.61`; grass tops force the light ink; concave edges are always dark). They live on `EDGE_LAYER = 2` and are drawn only by `EdgeMaskPass` (section 12), which composites them in the grade shader. On tiers with `edgeMask: false` the pass is not added and the grade opacities are zeroed.
- `makeGlowMaterial()`: unlit `MeshBasicMaterial` for emissive blocks (glow meshes cast shadows within `DETAIL_RADIUS`, so gem-capped spires and the crystal grove throw full silhouettes) (`LANTERN`, `CRYSTAL`, landmark gems), brightened by 1.5x. Faces are shaded by the radial up (not world Y, which mis-shaded gems on the planet's flanks), and get a radial sunburst surface from `aUv`/`aTint`: a bright core toward the paler tint, soft rays fanning from the face centre (angle-modulated so there is no regular X), and a darker rim.

---

## 7. Vegetation (`world/vegetation.ts`)

`createSphereVegetation(grid, seed, scene, density, windAmp, groundDetail)` returns `{ group, patchCount, chunkLoaded, chunkUnloaded, update, dispose }` and acts as the streamer's `ChunkListener`.

### Lazy patches

Vegetation is built per patch of `VEG_PATCH = 32` columns (a 13x13 patch grid per face). A patch is built when the first terrain chunk under it loads and freed when the last one unloads (`refs` reference count per patch key). A built patch with no content is stored as `null` so it is not rebuilt. A patch is therefore rebuilt identically each time: its RNG is seeded from `(seed ^ imul(patchKey+1, 0x9e3779b1))`.

Each patch is one `THREE.Mesh` (merged quads, `receiveShadow = true`, `castShadow = false`, `renderOrder = 2`, `matrixAutoUpdate = false`). All patches share one material (one program, one wind clock). Bounding spheres are inflated by `windAmp*2 + 0.25` so swaying tips stay inside the cull volume.

### Per-column content

For each column in the patch, using the column's tangent frame (`_up` = column direction, `_ta`/`_tb` tangents):

1. Skip empty columns and water (`layer <= SEA_LAYER` without a plant).
2. Skip unless the column has a plant, a `grassCap` top block, or a stone top.
3. If a plant is recorded in `grid.plants`: `drawPlant` and continue (the plant replaces the column's grass).
4. Otherwise: ground detail (if `groundDetail > 0`), then, if not bare stone, grass/flowers/blades/pebbles via `scatterColumn`. Both take `rise` (layers above sea) for the rocks (see Rocks below).

Two noise fields (`makeNoise3D` seeded `seed ^ 0x51ed` and `seed ^ 0xf10e`, sampled in 3D at `MEADOW_FREQ = 0.026` and `FLOWER_FREQ = 0.055` per world unit so patches are continuous across cube seams) give `lush` (meadow density) and `bloom` (flower drifts).

| Constant | Value | Use |
| --- | --- | --- |
| `GRASS_P` | 0.35 | Base tuft probability, x density x `(0.45 + lush*1.1)` |
| `TREE_P` | 0.04 | Small foliage clump (stump tuft plus wider cross) |
| `BLADE_P` | 0.12 | Tall lone blades, x density x `(0.4 + lush)` |
| `FLOWER_EDGE` / `FLOWER_P` | 0.58 / 0.55 | Flowers only where `bloom > 0.58`; probability ramps above |
| `PEBBLE_P` | 0.008 | Pebbles (`rocks.ts`), x `rockAt(rise)`, never animated |

Flower colours are drawn from `PETAL_COLORS` (the theme's petal colours), not leaves: canopies are mostly green and green flowers would vanish. Grass blade colours derive from the column's block: dark = `topTint x 0.86`, light = `top x 1.08`. Flowers are a stem tuft plus a small coloured box head that nods with the wind.

### Plant sprites (`drawPlant`, blocks in `plants.ts`)

Colour: tip = block `topTint ?? top`; base = `side` lerped 45% toward the tip (the raw side colour is authored for a shaded cube face and would read as a black stem). Shapes by id:

| Plant | Shape |
| --- | --- |
| `FERN`, `FERN_RED` | 3-5 arching fronds radiating from one root |
| `GRASS_TALL` | 4-6 blades, height 0.7-1.15 |
| `REED` | 3-5 tall nearly straight blades, height 1.1-1.7 |
| `SHRUB_TALL` | 6-9 wide blades, a dense clump |
| `MOSS_THICK` | 6-9 very short tufts, a low cushion |
| `LICHEN_PALE` | 2-4 flat pale boxes hugging the stone |
| `SCRUB_DRY` | Registered and recorded, but `drawPlant` has no `case` for it (draws nothing). See section 18 |

### Ground detail

`scatterGroundDetail` uses a *separate* RNG stream (`drng`, seeded `seed ^ 0x6d2b79f5 ^ ...`) so toggling the tier's `groundDetail` never moves where grass and flowers land.

| Item | Probability | Notes |
| --- | --- | --- |
| Rocks (`BOULDER_P`, `rocks.ts`) | 0.0045 x detail x `rockAt(rise)`, x3 on bare stone | Shape, size and weathering by altitude zone (see Rocks below) |
| Fallen logs (`LOG_P`) | 0.006 x detail, only `nearTrunk` | Long bark box (`TRUNK`/`TRUNK_PALE` side colour) with a moss strip |
| Mushrooms (`MUSHROOM_P`) | 0.05 x detail; x1 `nearTrunk`, x0.25 in open lush meadow (`lush > 0.7`), else 0 | 2-4 stems with caps from `PETAL_COLORS[0,2,3]` and `STONE_WARM` |

### Walker obstacles

Rocks and logs are drawn into the patch meshes, not the voxel grid, so the walker couldn't see them. While a patch builds, `scatterBoulder` returns the group's extent (`{ h: top above ground, r: reach }`) and a fallen log reports its thickness; anything at least `OBSTACLE_MIN_H = 0.2` tall is recorded in `obstacleH`, one byte per column in `OBSTACLE_STEP = 0.05` units (960 KB). Groups reaching past 1.2 units (erratics, tors, logs) also mark the 8 neighbouring columns. `veg.obstacleAt(face, u, v)` returns the height; `main.ts` wires it to `controller.obstacleAt`. Patches always exist around the player (`LISTEN_RADIUS`), and placement is deterministic, so the map is never cleared: a rebuilt patch writes the same values.

### Rocks (`world/rocks.ts`)

Rocks are drawn into the same vegetation patch meshes but authored in `rocks.ts`. `scatterBoulder` runs on the ground-detail stream (`drng`) and `scatterPebble` on the grass stream, so neither moves the grass layout. Both share their drawing primitives with `vegetation.ts` through `veg-geom.ts`, and pick the zone with `zoneOf(rise)` from `trees.ts`, so rocks and trees change at the same heights.

**Density.** `rockAt(rise) = clamp(0.1 + 0.11 x rise + 0.4 x max(0, rise - 15), 0.35, 7)` multiplies both: about 0.35x on the coast, 1x in the midlands, then a steep climb above the highland line up to 7x on the peaks. Snowfields are in `STONE_IDS`, so they get rocks (x3, as bare stone) and nothing else.

**Shapes per zone** (`SHAPES`, one weighted pick per rock group):

| Zone | Shapes (weights) | `WEATHER` size / moss / pale |
| --- | --- | --- |
| coast | cobbles 5, rounded 3, slab 1 | 0.75 / 0.05 / 0.15 |
| lowland | rounded 5, stacked 2, cobbles 1, slab 1 | 0.9 / 0.45 / 0 |
| midland | stacked 4, rounded 2, slab 2, scree 2, erratic 1 | 1 / 0.22 / 0.05 |
| highland | erratic 3, tor 3, scree 3, stacked 2, slab 1, shards 1 | 1.2 / 0.1 / 0.15 |
| treeline | shards 4, scree 4, standing 2, tor 2, erratic 1 | 1.1 / 0.03 / 0.3 |

| Shape | Build |
| --- | --- |
| cobbles | 3-7 low sea-worn stones, each two shrinking boxes so the top reads round |
| rounded | A half-sunk boulder of three narrowing tiers (a dome) |
| stacked | 1-3 stacked yawed blocks, half sunk |
| scree | 4-9 small angular stones spread over the column |
| slab | A wide low slab, 40% with a second broken piece |
| erratic | A 1.2-2 unit core with 2-4 smaller blocks fused to its flanks and top; spills past its column |
| tor | 3-5 flat slabs piled up, each offset and narrower than the one below |
| shards | 3-6 thin upright blocks of mixed height (frost-shattered) |
| standing | A tall narrow stone 1.2-2.2 high, 50% with a shorter shard beside it |

Every group draws a size `S = WEATHER.size x 0.6-1.3`, with 8% giants at 1.6x. Every block takes its own colour: one of the theme's three stone tops (`STONE`, `STONE_PALE`, `STONE_WARM`) scaled 0.7-1.12, then with chance `moss` lerped 15-40% toward the moss green, otherwise (50%) lightened toward white by up to `pale`. So rocks are mossy low down and bleached up high, in every theme's own stone colours.

**Pebbles.** A hit places one pebble (60%) or a cluster of 2-4 smaller ones. Each is round (45%), flat and elongated (35%) or a small chip, size 0.12-0.42, coloured like the zone's rocks (moss at half the boulder chance).

`nearTrunk` checks the four neighbours at `layer+1` for a block with `isTrunk` *and* `pattern == PATTERN.BARK`, so living and dead wood qualify but cacti (solid trunks with `PATTERN.CACTUS`) do not.

### Waterside, canopy floor and hanging growth

`createSphereVegetation(..., wet)` takes the distance-to-water map (`world/distance-maps.ts` `bakeWetMap`: 4-way BFS per face from every sea or fresh-water column, capped at `WET_MAX = 4`, one byte per column).

| Item | Where | Drawn |
| --- | --- | --- |
| Lily pads (`LILY_P = 0.09` x ground detail) | Fresh-water columns that are *still* (no 4-neighbour water surface lower, i.e. a lake, not a rapid) | 1-3 pads: two overlapping rotated flat quads (rim + face), low sway; 22% carry a pale flower |
| Reed clumps (`REED_P = 0.75` x density) | Dry columns exactly 1 from water, inside a reed-noise stand (`field(reedNoise) > 0.55`) | 5-9 tall reeds; 30% carry a dark cattail head. Replaces the column's grass |
| Leaf litter | Ground under a canopy column (`sway` top) | 2-5 flat flecks in the canopy's colour, dulled and browned |
| Hanging growth (`HANG_P = 0.12`) | Canopy undersides with >= 3 layers of air below, coast and lowland zones (x0.35 midland) | 1-4 vines or moss strands, tufts grown downward, swaying at the tips: short wisps (50%, 0.3-0.9), medium strands (35%, 0.9-2.2) and long lianas (15%, 2.2-4.0, often a twisted pair). Lengths scale with canopy height (`reach = clearance / 3`) but are capped at `VINE_MAX_DROP = 0.6` of the gap to the ground and at `VINE_MAX_LEN = 5`, so tall crowns no longer trail vines to the floor |

**Contact shadows.** Every blade's root vertices use `dark x ROOT_SHADE (0.72)`, so tufts sit in their own shade and read as rooted rather than pasted on.

`bloomAt(dir)` and `lushAt(dir)` expose the flower and meadow fields so critters can use the same drifts.

### Material and wind

`makeVegMaterial`: `MeshLambertMaterial`, vertex colours, `DoubleSide`, `depthWrite: false` (thousands of overlapping blades writing depth gave the outline pass a scratchy edge; they still depth-test). Normals are the surface up vector, not the blade facing, so blades are lit like the ground they grow from. Because `DoubleSide` flips normals on back faces, which would point blades into the ground and render them black, the fragment shader replaces `float faceDirection = gl_FrontFacing ? 1.0 : - 1.0;` with `1.0`. Per-vertex `aDetail = (sway, phase)`; vertex shader displaces tips along the local tangent frame: two sine waves, amplitude `sway^2 * uWindAmp` along `t1 + 0.55*t2`, with a slight downward bow `-up*|w|*a*0.18`. Program cache key `'VoxelWorld-sphereveg-v3'`.

---

## 8. Water (`world/water.ts`, `world/distance-maps.ts`)

### Shore-distance atlas (`bakeShoreMap`)

For every column of every face: 0 if land (`columnTop > seaLayer`), else the 8-way chamfer distance (weights 1 and sqrt 2) to the nearest land column, capped at `MAX = 8` columns. Two passes (forward, backward) per face. Packed into one `R8` `DataTexture` of `3*FACE_RES x 2*FACE_RES` (a 3x2 atlas of the six faces, tile `(face % 3, face / 3)`), value `d / MAX * 255`, linear filtering, no mipmaps. Distances do not cross cube seams, so a foam band can stop short at a seam (hidden by haze at that range).

Before the distance passes, each face's land is flood-filled and bodies under `MIN_ISLAND = 6` columns are sunk back into the sea, for this map only. Hundreds of lone sea-floor columns poke one layer above the sea; counted as shore, each ringed itself with foam, which read as random cream circles on open water.

Why it exists: the water shader needs depth and a shore line without reading scene depth (the depth pass renders the water too, which would be a feedback loop).

`SHORE_GLSL` provides `shoreDist(vec3 dir)`: picks the face from the dominant axis, builds `uv = (dot(d,tu), dot(d,tv)) / dot(d,n) * 0.5 + 0.5`, clamps half a texel inside the tile, and samples the atlas. Its face table mirrors `voxel.ts` and `dirToFaceUV`.

### Sea sphere (`createSphereWater(tier, shoreMap, foam)`)

A `SphereGeometry` at radius `PLANET_RADIUS + 11 - 0.5` (just under layer-11 voxel tops, to avoid z-fighting with shoreline voxel sides), subdivision `sub*2 x sub` with `sub = 128` on `high` and 64 otherwise (the tier field `waterSubdivision` is not used by this function). With no displacement the mesh is only a carrier for per-pixel shading. Blended, `depthWrite: false`, polygon offset (1, 1), fog on. **Drawn in the opaque list** (`transparent: false` with `CustomBlending` SrcAlpha / OneMinusSrcAlpha, since three forces no blending for `NormalBlending` on non-transparent materials) at `renderOrder 1`: after the terrain (0) and before the vegetation (2). Vegetation writes no depth, so as a transparent material the sea drew after it and painted over every reed or shrub standing in front of sea-level water (coasts, river mouths, ponds carved to sea level). Upland rivers are opaque voxels and never had the problem.

- Waves: **per-pixel normals, no vertex displacement.** `waveGrad(p, t)` returns the world-space gradient of four 3D plane waves (amplitudes 0.21/0.14/0.06/0.025, wave numbers 0.34/0.51/1.07/1.93, directions spread over 3D), sampled at the fragment's world position, so the field is seamless everywhere on the sphere. The normal is `normalize(up - tangential(grad))`. The sphere's vertices are ~17 units apart, longer than the waves, so the old vertex displacement only aliased into facets; and the old `vWorld.xz` projection streaked into vertical lines along the equator. Far from the camera (250-900 units) the gradient is calmed by 60% so sub-pixel waves don't sparkle.
- Detail (`WATER_DETAIL`, every tier except `low`/`very-low`): `rippleGrad` adds three fine wind ripples, faded out between 30 and 120 units before they alias; a broad sun path (`pow(N.H, 14) * 0.12`) on the swell; and glitter, cells that flash only near the mirror angle (faded out by 150 units); at night a silver moonlight path (`pow(N.Hm, 120)` glint plus a soft `pow(N.Hm, 18)` path, the moon opposite the sun), gated by the clock-based `uNight` so it appears exactly when the sky is dark.
- Depth (with `USE_SHORE_MAP`): `shore = shoreDist(up)` (0 at coast, 1 far out). `depth = uSeaDepth(11) * mix(0.12, 1.6, smoothstep(0, 0.9, shore))`, then `*= 1 + (1 - N.V)*0.8` so grazing views see more water. Without a shore map (`very-low`): `shore = 1`, `depth = uSeaDepth`, a flat single-depth sea.
- Colour: Beer-Lambert extinction `exp(-uExtinction * depth)` with `uExtinction = (0.28, 0.06, 0.02)` (tuned for the 11-layer sea; `WATER.extinction` would kill all colour at this depth and is not used). Colour ramps `shoal -> shallow` (smoothstep 0..0.35 of `depth/(uSeaDepth*1.6)`) `-> deep` (0.3..1.0), then multiplied by the extinction at 60%.
- Caustics: a two-layer noise web evaluated in a tangent-plane frame built from the local up (`cT = normalize(cross(up, +Y or +X near the poles))`), not world XZ, scaled by `uCaustic` and faded out with shore distance (`1 - smoothstep(0.05, 0.6, shore)`).
- Reflection: fresnel `pow(1 - N.V, 5)`; the sky term is `mix(uHorizon, uSky, max(dot(N, up), 0))` keyed on the local up (not world Y), mixed at `fresnel*0.6`; sun specular `pow(N.H, 80)*2`. All sun terms are faded by `smoothstep(-0.05, 0.12, dot(up, sunDir))`, so there's no glint once the sun is below the *local* horizon, and `uSunColor` is the live sun colour (main.ts copies `atmo.sun.color` each frame), so the glitter path turns gold at sunset.
- Alpha: `mix(opacity*0.55, opacity, smoothstep(0, 0.5, shore)) + fresnel*0.3` (clear shallows, opaque offshore).
- Shore foam (`USE_SHORE_FOAM`, defined only if `foam && shoreMap`, i.e. tier `shoreFoam`): two bands roll toward the coast (phase `fract(0.22t + i/2)`, position `0.42*(1 - phase)` in `shoreDist` units), a steady lip at `sd < 0.06`, noise-masked into patches, faded out between 60 and 140 units from the camera, mixed at 0.85 into colour and 0.7 into alpha.

**Night.** The sea is unlit and its colours are the palette's daytime ones, so `update(dt, night)` sets `uNight` and the shader dims it to a deep blue-black with a cool tint and a faint sheen on the brightest crests. Fresh water darkens via the voxel shader (night recovered from `uAmbientTint.b`).

`update(dt)` advances `uTime` and re-copies the palette colours (`WATER.shoal/shallow/deep`, `SKY.horizon/zenith`) and the sun direction each frame, so palette switches and the day cycle apply without rebuilding. `main.ts` also pushes `dayNight.sunDir` into `uSunDir`.

---

## 9. Sky and lighting

### Shared sky model (`render/sky.ts`)

`SKY_UNIFORMS_GLSL` and `SKY_FN_GLSL` define `skyRadiance(dirW)`, used by both the sky dome (`lighting.ts`) and the aerial-perspective pass (`postfx.ts`). Sharing one function guarantees the colour that distant geometry fades toward is bit-for-bit the sky colour in that direction, so the horizon line disappears. Everything is linear; tone mapping happens once in the grade pass.

Contents: zenith-to-horizon gradient (smoothstep on height). Below the skyline the colour deepens quickly (from `y = 0` to `-0.16`) toward a blue `mix(uSkyNadir, uSkyZenith x 0.72, 0.55)`. On a planet that region is the deep air past the limb and fills the lower view from any height; fading only 0.42 below the horizon left a pale horizon-coloured wall there; a two-lobe forward-scatter halo (`pow(s, 6)`, `pow(s, 1.5)` with a wider lobe near the horizon); sun limb glow, disc and sunset limb wash; night darkening (`mix(col, col*0.04, uNight*0.96)`); `nightSkyAddons` (moon disc and glow, Milky Way with a rift, nebulae, stars rotated by `uStarAngle` about a fixed axis; the full galaxy/nebula path only runs when `uNightSkyFull > 0.5`); and `_aurora(dir)` (curtain aurora with ripple, rays, pulse and breathing, active when `uNight * uAurora > 0`).

### Sphere orientation: `uSkyUp` and `_toSky`

The sky model is authored with +Y up. On a sphere the viewer's up is the planet-radial direction, so every lookup is rotated by `_toSky(v)`: shortest-arc (Rodrigues) rotation taking `uSkyUp` to +Y, with `axis = normalize(vec3(-up.z, 0, up.x))`; identity when `up.y > 0.99999`; a 180 degree rotation about X when `up.y < -0.99999`. Without this the gradient, sun height, sunsets and stars were keyed on world Y, so away from the planet's north pole the horizon and zenith were sideways. `skyRadiance` rotates both the view direction and `uSunDirWorld`; stars use the world direction for the celestial rotation but the local direction for horizon fades. `uSkyUp` is set to `normalize(camera.position)` in both `Atmosphere.update` (dome) and `PostFX.render` (haze pass). `scripts/check-sky-frame.ts` mirrors the GLSL and asserts the mapping (and also asserts the axis expression is still in `sky.ts`).

### `Atmosphere` (`render/lighting.ts`)

- Fog: `THREE.FogExp2(hazeColor, 1/AERIAL_D)`, `AERIAL_D = 90`. The shared `THREE.ShaderChunk.fog_fragment` is patched once, by `patchFogNear` in the first `Atmosphere` constructor (before any shader compiles), to subtract the tier's `fogNear` (default `FOG_NEAR = 180`; 225 mid, 300 high) from the fog depth before squaring (raised from 96 so the clear radius spans the extended stream radius) (clear air near the camera; without it, FogExp2 bites from distance zero and washes the whole frame). If the chunk text changes shape the patch warns and is skipped. `setAerialD` (settings fog distance, multiplied by the tier's `fogScale`) and `setFogEnabled` keep `scene.fog.aerialD`, which postfx reads each frame; postfx's `uFogNear` is the same tier `fogNear`. `hazeColor = SKY.haze.lerp(SKY.horizon, 0.35)`.
- Sky dome: sphere radius `worldSize*2.6` (worldSize = 800), `BackSide`, `depthWrite: false`, `renderOrder -1000`, positioned on the camera each frame. Fragment adds a very faint banded cloud (+3.5% max) on top of `skyRadiance`.
- Lights: shadow-casting `DirectionalLight` sun (intensity `RIG.sun = 1.85`), `HemisphereLight` (`RIG.hemi = 1.08`), a camera-side lavender `DirectionalLight` fill (`RIG.fill = 0.22`), `AmbientLight` in haze colour (`RIG.amb = 0.12`). Intensities are overwritten each frame by `DayNight`.
- Shadows: VSM; map size, blur samples and frustum half-extent from the tier (`min(worldSize*0.42, tier.shadowExtent)`); resolution capped by `MAX_TEXTURE_SIZE`, read from the live renderer (`renderer.capabilities`, not a throwaway probe context, which leaked: mobile browsers cap live contexts); `bias -0.00018`, `normalBias 0.1`, radius 2.25, intensity 0.72 (raised from 0.48 in steps: shadows read too faint); `setShadowResolution` (the settings slider) rounds to 1024-multiples within 1024..4096 (0 disables) and is **capped at `shadowCap`**, the tier's `shadowRes` after the `MAX_TEXTURE_SIZE` cap. Without the cap, the stored default (3072) was applied at boot on every device, so very-low phones (tier 512) and low laptops (1024) ran a 3K VSM.
- **Shadow stability (anti-shimmer).** Three things kept shadow edges crawling, and each is fixed:
  1. `followTarget(cameraPos)` centres the frustum on the viewer in **3D**. It used to move only along world X/Z, a flat-world holdover: away from the equator the viewer was hundreds of units off in Y, so near shadows were soft, faint or missing. At 86 degrees latitude the centre is now within one texel of the camera.
  2. The centre is **snapped to whole shadow texels** in the light's view plane, so moving doesn't slide the map by sub-texel amounts.
  3. The shadow light's **direction is quantised** (`SHADOW_DIR_STEP = 0.002` rad, about 0.11 degrees, in `DayNight`). A sun that moves every frame shifts the whole map by a fraction of a texel every frame, so edges shimmered even when standing still, and the snap grid itself rotated. The sky, sun disc and shading keep the smooth sun direction; only the shadow light steps.
- Hemisphere light axis: `HemisphereLight` takes its sky axis from its position (it looks at the origin). Left at the default +Y it lit the planet by world up, so on the flanks every face got the full blue sky term and the scene read cold. `Atmosphere.update` sets `hemi.position = normalize(camera.position)` each frame so its sky axis is the viewer's local up.

### Day/night (`render/day-night.ts`)

`timeOfDay` in [0,1): 0 midnight, 0.25 sunrise, 0.5 noon, 0.75 sunset. Starts at 0.5; `dayLengthSeconds = 1200` (settings "Day speed" divides this). `getNightFactor() = max(0, (|t - 0.5|*2 - 0.3)/0.7)`.

Keyframes at `TIMES = [0, 0.2, 0.27, 0.5, 0.73, 0.8, 1]` (midnight, predawn, sunrise, noon, sunset, dusk, midnight), linearly interpolated per segment:

| Channel | Values |
| --- | --- |
| zenith | `0x080c18, 0x0e1630, 0x2a3a6a, 0x4878a8, 0x1e2a5a, 0x0e1228, 0x080c18` |
| horizon | `0x0c0a08, 0x2a1808, 0xe87840, 0xa0b0b8, 0xd85830, 0x281808, 0x0c0a08` |
| haze | `0x080c10, 0x1e1408, 0xe09050, 0xb0c0c8, 0xe09050, 0x1e1408, 0x080c10` |
| sunColor | `0xa0b8c0, 0xff8830, 0xff6820, 0xffe8b8, 0xff6820, 0xff8830, 0xa0b8c0` |
| sunIntensity | `0.02, 0.25, 0.75, 1.85, 0.75, 0.25, 0.02` |
| hemiIntensity | `0.1, 0.25, 0.55, 1.08, 0.55, 0.25, 0.1` |
| fillIntensity | `0.01, 0.05, 0.12, 0.22, 0.12, 0.05, 0.01` |

Sun direction: `a = t*2pi`; `sunDir = normalize(-cos a, sin a*1.1 - 0.1, 0.3)` (a fixed world-space arc; the sun is not tied to a latitude). Moon is the opposite. Each frame `update` sets: sun position (relative to the shadow target), light intensities/colours (fill colour = sun colour lerped 60% toward `0x8090c0`), sky dome uniforms (`uSkyZenith`, `uSkyHorizon`, `uSkyNadir` <- haze keyframe, `uSunDirWorld`, `uSunGlow` scaled by `max(0, sunDir.y)*intensity*0.087`, `uSunColor` scaled by `max(0, sunDir.y + 0.15)`), night uniforms (`uNight`, `uAurora = max(0, (night-0.5)/0.5)`, `uAuroraTime += dt*0.3`, `uMoonDir`, `uStarAngle += dt*0.0001`), fog colour and renderer clear colour <- haze keyframe, and, when `shadowMap.autoUpdate` is off (`low`, `very-low`), a manual shadow refresh whenever `sunDir.y` has moved more than 0.009 **or** the shadow frustum centre has moved more than `SHADOW_MOVE = 4` units (otherwise walking or flying at noon left a stale map whose shadows slid with the viewer).

Voxel material tints pushed each frame via `voxelUniforms`: `uSunDir`; `uSunAmbient = 0.08 + elev*0.18`; `uFillAmbient = 0.04 + (1 - elev)*0.04` (`elev = max(0, sunDir.y)`); `uSunTint` = sun colour pulled toward neutral by `horizonWarm = max(0, 1 - 2.5 elev)^2 * 0.6`; `uAmbientTint = (1 - 0.08n, 1 - 0.04n, 1 + 0.12n)` with `n` the night factor.

`applyNoonSky(sky, sunColorHex)` themes the cycle with the active palette: noon (index 3) zenith/horizon/haze and sun colour take the palette values outright; sunrise and sunset (indices 2 and 4) restart from untouched copies of the authored twilight (`TWILIGHT`) and lean toward the palette: zenith 45%, horizon and haze 35%. Night keyframes are never changed. Resetting from `TWILIGHT` each call means repeated palette switches never drift. Called at startup with the starting palette and on every live switch.

---

## 10. Post-processing (`render/postfx.ts`)

`createPostFX(renderer, scene, camera, edgeMaterial, tier)` builds an `EffectComposer` on a HalfFloat render target (no MSAA):

```
SceneDepthPass -> [EdgeMaskPass] -> Atmosphere(haze) -> [UnrealBloom] -> Crepuscular -> Grade -> [SMAA | FXAA]
```

Bracketed passes depend on tier flags. Everything before Grade is linear HDR.

- `SceneDepthPass`: renders the scene into a dedicated FBO that owns the `DepthTexture`, and blits colour to the composer's read buffer. The depth texture is never a composer ping-pong target, so no pass samples depth while writing to it (WebGL feedback loop).
- `EdgeMaskPass` (`edgeMask` tier flag, `high` only): re-renders the `EDGE_LAYER` outline geometry to a two-channel coverage mask using MAX blending (overlapping round-capped segments become a union), depth-tested against the scene depth, with fog/mist applied in the edge shader.
- Atmosphere pass (`haze`): one fullscreen shader off a single depth fetch: large-scale AO (rosette taps, `uAOTaps` from tier, radius 2.4, strength 0.24), voxel-cloud shadows (tier; section 13), distance desaturation (`uDesat 0.32`), per-pixel pull toward the true directional sky colour (`uSkyBlend 0.4`, uses `skyRadiance` with `uSkyUp`), analytic exponential height-fog ground mist (`uMistBase 8`, `uMistH 9`, `uMistDens 0.012`, `uMistMax 0.2`; the mist path starts at `0.75 x uFogNear`), sun in-scatter (0.28), four-tap defocus (`uDof` 1.2 px at full haze, 0 when tier `dof` is false). `uAerialD` mirrors the scene fog; `uFogNear = FOG_NEAR`.
- Depth: the haze pass also dims the midground with distance (`uDepthDim 0.22`, rising from `0.35 x uFogNear` to `1.6 x uFogNear` and fading out where fog dominates), so near, mid and far separate into layers rather than all lightening toward the haze.
- Bloom: runs after the atmosphere on purpose (haze acts as a light source). Overridden at construction to `threshold 1.25, strength 0.22, radius 0.9` because the palette's bloom numbers are display-space intuitions and the pass sees linear HDR. Added only if tier `bloom`. (The palette's `GRADE.bloom` is still copied onto the pass by `onPaletteChange`, which overrides these constants after the first palette switch. See section 18.)
- Crepuscular rays: radial blur toward the sun's screen position, `uTaps` from tier (0/4/4/0/0, 12 on high), active only when `uSunVisible > 0.01`. Taps beyond 8 subdivide the same ray length and total decay (`span = max(taps, 8)`, `decay^(8/span)`), so extra taps only remove banding and 4/8-tap tiers are unchanged. `main.ts` computes the sun NDC position and visibility each frame.
- Grade (`GradeShader`): ACES tone mapping and sRGB conversion performed inside the shader (`material.toneMapped = false`; replaces a separate OutputPass), then lift/gamma/gain, saturation, contrast, vignette, grain (0.006), chromatic aberration (0.0008), a faint "milk" lilac lift (0.01), a highlight knee (0.8), and the edge ink composite (`tEdges` mask, `uEdgeDark (0.39, 0.32, 0.43)`, `uEdgeLight (0.94, 0.91, 0.93)`, opacities mixed in display space after tone mapping so pale ink cannot become an emitter). Grade values come from `GRADE` (palette). `B` toggles the opacities between 0 and (0.64 dark, 0.30 light). At night (`uNight`) both inks are scaled down: they are fixed display colours applied after tone mapping, so on the dark night scene even the dark ink read as a bright outline. The light ink dims to ~12% and mostly fades; the dark ink drops below the terrain to read as a shadow line.
- AA: SMAA (`high`, `mobile-high`, `mid`), FXAA (`low`), none (`very-low`). `needsSwap = false` on these passes avoids the composer ping-pong that caused a depth-texture mismatch and a full-screen flash.

Per-frame savings: the AO and crepuscular loops `break` at the tier's tap count. A `step()`-weighted tap still paid its texture fetches, so 4-tap tiers had been fetching all 8 (16 depth reads for AO). The crepuscular pass is disabled while the sun is off-screen (`setSunScreenPos`), and the haze pass only calls `skyRadiance` where `fog x uSkyBlend > 0.003`. That lookup is costly at night (Milky Way) and invisible inside the clear radius.

`render(dt)` per frame updates times, inverse projection/view, camera position, `uSkyUp`, fog sync (`uAerialD`, `uMistMax` zeroed when fog is disabled) and calls `composer.render`. `setSize` resizes all targets; `setSunScreenPos` feeds the crepuscular pass.

**Dynamic resolution** (`main.ts` `govern()`, after entry, off with `?capture=1`). Over 2 s windows: if fps < 48 while main-thread time is under 60% of the frame (GPU-bound), render scale drops 10% (floor 70%) via `renderer.setRenderScale` + resize; after a run of windows at >= 54 fps it climbs back 5%. Windows while terrain streams (> `STREAM_BUSY = 24` queued chunks) are discarded: those slow frames are mesh uploads, not fill rate, and judging them pinned the scale at 70% after every teleport or drone launch. Each failed step up doubles the wait before the next try (3 -> 48 windows), so it settles instead of see-sawing (every change reallocates the render targets).

**Frame cap.** On `mobile-high`, and on touch devices below `high`, the loop holds about 60 fps by tracking when the next 60 Hz frame is due (`frameDue`, 1.5 ms slack for rAF jitter, never more than one frame behind so a stall doesn't burst). A 120 Hz phone otherwise rendered everything, including a VSM update, twice as often and heated and throttled. The previous rule, "skip if under 15.5 ms since the last frame", ran **90 Hz screens at 45 fps** (48 at 96 and 144 Hz, 55 at 165): a frame arriving just early was skipped and the next one was a full refresh late. Simulated with jitter, the new rule holds 60 at 60/90/96/120/144/165 Hz.

**Black-frame guards.** Two causes of a one-frame black flash (most often in fly/drone):
1. *Non-finite pixels through bloom.* A NaN or Inf anywhere in the HDR image is smeared over the whole frame by the bloom mip chain. The voxel shader's derivative normal (`cross(dFdx(pos), dFdy(pos))`) is zero on sub-pixel faces seen from altitude, and `normalize(0)` is NaN; it now falls back to the vertex normal. A runtime probe still found ~1 stray non-finite scene pixel per ~20 frames in flight from other sources, so the haze pass (the first full-screen pass) **sanitises** its output: non-finite becomes 0 (`isnan`/`isinf` plus a `< 1e6` comparison, which a NaN can't pass even where fast-math folds `isnan`), and HDR is capped at 64.
2. *Canvas resize after drawing.* The dynamic-resolution governor resized the canvas (which clears it) after the frame was drawn, so the browser could show the empty canvas for a frame. Scale changes are now applied at the start of the next frame, before it draws.

`renderer.ts`: `antialias: false`, `powerPreference: 'high-performance'`, `ACESFilmicToneMapping`, `VSMShadowMap`, pixel ratio capped at the tier's `dprCap`, clear colour `0x07070a`, `preserveDrawingBuffer` only with `?capture=1`, `shadowMap.autoUpdate = tier is not low/very-low`.

---

## 11. Palette system (`core/palette.ts`, `core/blocks.ts`)

### Structure

Two modules: **`core/blocks.ts`** says what each block *is* (ids, `BlockDef` fields, `PATTERN` / `ROCK` / `GROUND_MAT`, `registerBlock`); **`core/palette.ts`** says how the world is *coloured* (sky, light, grade, themes) and recolours the palette-driven blocks in `setVoxelPalette`. `palette.ts` imports `blocks.ts`, never the reverse. Every module imports block things from `core/blocks`.

Atmosphere and block colours are exported as mutable objects that are zero-initialised and filled by `setVoxelPalette`: `SKY` (`zenith, horizon, ground, haze, sunTint`), `LIGHT` (sun/sky/ground/fill colours and intensities, `sunDir`), `FOG` (`color` is the same object as `SKY.haze`; `near 74, far 248, heightTop 30, heightFalloff 0.055, density 0.92`; only some fields are consumed), `WATER` (`shoal/shallow/deep` palette-driven; `warm, sheen, edge` constant; `level 24.35`, `opacity 0.88`, `extinction`, `density 0.23`, `saturation 1.2`, `cellTone`, `caustic 0.6`, `reflect 0.85`), `PETAL_COLORS` (6 slots), `MOTE_COLORS` (4 constant), `GRADE`. Systems read these objects every frame or at build time; they must not copy values at import time.

`BLOCKS` (`core/blocks.ts`) is the block library (ids: AIR 0; `GRASS 1, GRASS_LIGHT 2, GRASS_DEEP 3, SOIL 4, SAND 5, GRASS_STONE 6, GRASS_LIGHT_STONE 7, GRASS_DEEP_STONE 8, STONE 10, STONE_PALE 11, STONE_WARM 12, PATH 13, PLANK 20, PLANK_PALE 21, BEAM 22, TRUNK 23, TRUNK_PALE 24, LEAF_PINK..LEAF_ROSE 30-35, LANTERN 40, CRYSTAL 41, CLOTH_PINK 42, CLOTH_CREAM 43, ROOF_ROSE 44, ROOF_LILAC 45`). Dynamic blocks are added with `registerBlock(name, def)` (ids 60..250, `Uint8`). `BLOCK_BY_ID` is the id lookup. Every field is declared and documented on the `BlockDef` interface: `sway` (leaves; the sway bit), `solid` (with sway: a bush obstacle), `isTrunk` (obstacle for walker and dog), `isWater`, `emissive` (glow buffer), `grassCap`, `stoneSubstrate`, `lightEdge`, `fringe`/`fringeColor`, `topPattern`, `topTint`, `groundMat`, `rockStyle`, `barkStyle`, `obstacleH` (sprite plants the walker can't pass), `mapColor`. Ground blocks carry a `groundMat`: GRASS* -> grass, SOIL -> soil, SAND -> sand, STONE/STONE_WARM -> stone, STONE_PALE -> pale stone, PATH -> path, DEADWOOD (trees.ts) -> deadwood.

### `VoxelPalette`

```ts
interface VoxelPalette {
  label: string;
  grass, grassLight, grassDeep, soil, sand, stone, stonePale, stoneWarm: number; // sRGB hex
  foliage: [6 hex];   // LEAF_PINK..LEAF_ROSE
  water: { shoal, shallow, deep };
  sky: { zenith, horizon, ground, haze, sunTint };
  light: { sunColor, sunIntensity, skyColor, groundColor, hemiIntensity, ambient, fillColor, fillIntensity };
  petals: [6 hex];
  grade: { exposure, lift[3], gamma[3], gain[3], saturation, contrast, vignette, bloom{strength,radius,threshold} };
}
```

The Spring sky is deliberately blue: zenith `#3f7fd6`, horizon `#9cc4ec`, haze `#86a8cf`. The haze is both the fog colour and the sky's nadir, so from altitude it is what fills the view below the horizon. A pale haze read there as a white wall. The earlier near-white horizon and haze washed the whole sky, and everything that fades into the haze, toward white. The haze pass's `uSkyBlend` is 0.4 for the same reason.

### Foliage slot-role convention

The six `foliage` slots have the same *role* in every theme, because other systems borrow slots by index:

| Slot | Role |
| --- | --- |
| 0 | primary blossom |
| 1 | pale blossom |
| 2 | accent |
| 3 | pale / cream |
| 4 | leaf green (the only green slot; flowers and butterflies never use it) |
| 5 | deep accent |

Terrain's `LEAF_ROLE` (section 4) composes tree colours from these slots; flowers, mushroom caps and butterflies use `PETAL_COLORS` (and caps use `petals[0,2,3]`).

### Themes

`VOXEL_PALETTES` keys (twelve): seasonal `Spring` (default, "Spring Blossom"), `Autumn` ("Autumn Woodland"), `Alpine` ("Alpine Snow"), `Desert` ("Desert Dunes"), `Alien` ("Alien Biome"); Solar System `Mercury`, `Venus`, `Mars`, `Jupiter`, `Saturn`, `Uranus`, `Neptune`. Consistency conventions in the file: grade saturation roughly 1.0-1.18 and contrast 1.05-1.08, ground quieter than foliage, daytime sky never near-black.

### `NATURAL` filter

Every theme passes through one shared filter so none looks dyed:

| Field | Value | Effect |
| --- | --- | --- |
| `desat` | 0.1 | Fraction of each block colour pulled toward its luminance |
| `warm` | 0.012 | Adds `warm*lum` to red, subtracts from blue (linear) |
| `maxGradeSat` | 1.04 | Cap on `GRADE.saturation` |
| `maxContrast` | 1.12 | Cap on `GRADE.contrast` (floor is 1.08) |

`naturalise()` is applied to every block `top` colour. In addition `LIGHT.skyColor` is lerped 35% toward `(0.72, 0.70, 0.66)` (the hemisphere sky term is the largest cool cast on the scene).

### `setVoxelPalette(name)`

Unknown names are ignored. Otherwise: sets `activePaletteName`; for each palette-driven block copies the naturalised `top` and derives `side = top*sideFactor`, `bottom = top*bottomFactor`, and `tint/topTint/fringeColor = top*sideFactor` (factors 0.88/0.78 for grass and leaves, 0.9/0.8 for soil/sand/stone; `GRASS_*_STONE` use the grass colours); copies water, sky, light, petal and grade values into the shared objects in place.

### Startup and URL

At module load, a block runs `setVoxelPalette(?palette=<key> if it is a valid key, else 'Spring')` before any world code, so the world is built with the right colours. `main.ts` then calls `dayNight.applyNoonSky` for the starting palette.

### Live switch (`main.ts` `settings.onPaletteChange`)

1. `setVoxelPalette(name)`.
2. Sky dome uniforms (`uSkyZenith/Horizon/Nadir/uSunGlow`) from the new `SKY` with the same lerps used at construction.
3. `atmo.hazeColor`, scene fog colour.
4. `dayNight.applyNoonSky`.
5. Hemisphere light colours.
6. Grade uniforms (`uLift/uGamma/uGain/uSat/uContrast/uVignette/toneMappingExposure`) and bloom strength/radius/threshold from `GRADE`.
7. `sphereMap.rebake()`.
8. `world.streaming.rebuildAll(...)` at the current airborne or walking direction (colours are baked into mesh vertex attributes; vegetation patches rebuild through the listener since they read block colours at build time).

Water re-reads `WATER`/`SKY` every frame and needs no step. Petal particle colours are baked into instance buffers; `particles.recolorPetals()` exists but is not called from the switch path (see section 18).

---

## 12. GPU tiering (`render/gpu-tier.ts`)

Tiers: `high`, `mobile-high`, `mid`, `low`, `very-low`.

### Detection

`probeGpu()` returns `{ renderer, webgl2, mobile, cores, memGB }`: creates a throwaway WebGL2 context, reads the renderer string (`WEBGL_debug_renderer_info` unmasked renderer when available, else `RENDERER`), then releases it with `WEBGL_lose_context`. `mobile` is true for `Mobi|Android|iPad|iPhone|iPod` UAs or for iPadOS 13+ (a `Macintosh` UA with `maxTouchPoints > 1`, since no Mac has a touchscreen). `memGB` is `navigator.deviceMemory` (undefined on Safari/Firefox; used only to push a device *down*).

`classifyGpu(probe)` is pure (checked by `scripts/check-tiers.ts`):

- No WebGL2 -> `very-low`. The probe context requests `powerPreference: 'high-performance'` like the real renderer, so hybrid laptops are tiered on the GPU the game runs on. Software renderers (`swiftshader|llvmpipe|software|microsoft basic render`) -> `very-low` on mobile, `low` otherwise.
- Mobile: any "Apple" GPU first: `mobile-high` (`mid` if `memGB <= 2`). It must come before the core count because Safari's `hardwareConcurrency` isn't physical and can report 2-4 on capable iPads. Then `memGB <= 2` or `cores <= 4` -> `very-low`; Adreno 7xx -> `mobile-high`, 630-6xx (2018-20 flagships) -> `mid`, 610-62x (budget) -> `low`, older -> `very-low`; Xclipse/Immortalis -> `mobile-high`; Mali-G610+, G78, G77, G76 -> `mid`, older -> `very-low`; unknown: `cores >= 8` -> `mid` else `very-low`.
- Desktop: `memGB <= 2` or `cores <= 2` -> `low`; older or entry-level discrete GPUs (GTX 7xx/9xx/1030-1050, GTX 1630/1650, MX laptop chips, GT-series, RX 550/560, Quadro K/M/P: 2-4 GB, about 2014-19) -> `mid`; other discrete/Apple Silicon (`nvidia|geforce|quadro|rtx|radeon (rx|pro)|rx NNN|apple mN|apple gpu`, excluding Vega/Radeon(TM) Graphics iGPUs) -> `high` if `cores >= 4` else `mid`; Intel Arc A-series -> `high`; Arc iGPU / Iris Xe / Radeon 6xx-8xxM / generic Radeon Graphics -> `mid`; other Intel -> `low`; unknown: `cores >= 8` -> `mid` else `low`.

`detectGpuTier()`: `?tier=<high|mobile-high|mid|low|very-low>` overrides detection (testing a phone profile or rescuing a misclassified device).

### `TIER_SETTINGS` fields

| Field | high | mobile-high | mid | low | very-low | Meaning |
| --- | --- | --- | --- | --- | --- | --- |
| `dprCap` | 2 | 1.5 | 1.25 | 1 | 1 | Max device pixel ratio |
| `maxMegapixels` | 4.2 | 2.0 | 2.4 | 1.6 | 1.0 | Drawing-buffer pixel budget; DPR is lowered to fit (HiDPI laptops and large iPads otherwise meant about 8 MP of HalfFloat post targets) |
| `shadowRes` | 3072 | 2048 | 2048 | 1024 | 512 | VSM map size; also the ceiling for the settings slider (`shadowCap`) |
| `shadowBlurSamples` | 12 | 8 | 8 | 4 | 4 | VSM blur taps |
| `shadowExtent` | 90 | 80 | 85 | 100 | 80 | Shadow frustum half-extent. Tightened on the top three tiers for texel density (high 12.8 to 17 texels/unit): sharper, steadier near shadows; beyond it shadows are small and in haze |
| `cameraFar` | 6000 | 3000 | 3000 | 1500 | 1200 | Camera far plane |
| `bloom` | yes | yes | yes | no | no | Bloom pass |
| `aoTaps` | 8 | 4 | 4 | 0 | 0 | Large-scale AO taps |
| `dof` | yes | yes | yes | no | no | Defocus in haze pass |
| `crepuscularTaps` | 12 | 4 | 4 | 0 | 0 | God-ray taps (above 8: finer steps over the same ray) |
| `edgeMask` | yes | no | no | no | no | EdgeMaskPass (doubles scene draw calls); also gates building outline edges at all |
| `cloudShadow` | yes | yes | yes | no | no | Voxel-cloud shadows (coverage map + haze pass; skipped at low sun) |
| `nightSkyFull` | yes | yes | yes | no | no | Milky Way/nebula path |
| `aaQuality` | smaa | smaa | smaa | fxaa | none | AA pass |
| `streamRadius` | 28 | 16 | 20 | 9 | 7 | Terrain stream radius (chunks, ~29 units each): high reaches ~815 units, mid ~580. Raised from 22/17; mid stops at 20 because it includes shared-memory iGPUs and 2019-21 phones. Vegetation stays capped at `LISTEN_RADIUS` (16) on every tier. On touch devices `main.ts` caps the radius at mobile-high's 16, so phones classed `mid` (2019-21 Adreno 6xx / Mali-G7x, 4-6 GB shared with the GPU) don't take on mid's ~500 MB of geometry |
| `fogNear` | 300 | 180 | 225 | 180 | 180 | Fog clear radius (world units), patched into three's fog chunk and the haze pass, so a longer stream isn't hidden in haze |
| `fogScale` | 1.45 | 1 | 1.15 | 1 | 1 | Multiplier on the settings fog distance (`setAerialD`) |
| `waterSubdivision` | 64 | 32 | 32 | 16 | 4 | Declared; the sea sphere does not read it |
| `particleCount` | 1200 | 700 | 600 | 200 | 0 | Declared; capped at 300 by main.ts |
| `grassDensity` | 1 | 0.7 | 0.8 | 0.45 | 0.25 | Grass tuft coverage |
| `birdFlock` | 14 | 10 | 9 | 0 | 0 | Max birds per flock |
| `clouds` | 26 | 18 | 18 | 10 | 0 | Cloud count |
| `critters` | 28 | 18 | 18 | 0 | 0 | Butterflies (fireflies = 2x) |
| `groundDetail` | 1 | 0.7 | 0.8 | 0.45 | 0.25 | Boulder/log/mushroom multiplier |
| `shoreFoam` | yes | yes | yes | no | no | Animated foam line |
| `foliageDetail` | yes | yes | yes | yes | no | `FOLIAGE_DETAIL` define (terrain, ground-material, bark and canopy detail) |
| `buildBudgetMs` | 5 | 3 | 4 | 3 | 2 | Per-frame chunk meshing budget (predictive; section 5) |

Trees are kept at every tier; only grass and ground clutter scale.

### Startup checks (`main.ts`)

- WebGL2 probe: a throwaway canvas requests `webgl2`, listening for `webglcontextcreationerror` to capture the browser's reason; failure shows the reason on the boot screen and aborts. The probe context is released with `WEBGL_lose_context`.
- Startup errors: `start().catch` shows the actual reason (`Unable to start: <message>`) and suggests `?tier=low`. An out-of-memory RangeError, a shader error and a context failure used to all look identical. `sessionStorage` calls are guarded (they throw in blocked or private modes).
- Context loss: `webglcontextlost` is prevented and, once per session (`sessionStorage['voxel-planet.gl-reloaded']`), the page reloads after 800 ms (streamed chunks and render targets would otherwise all need rebuilding). A second loss shows a message suggesting `?tier=low`. After 60 s of stable running the flag is cleared, re-arming one reload (repeated GPU resets cause Chrome to block WebGL for the whole site).

---

## 13. FX (`fx/`)

### Particles (`particles.ts`)

`createParticles(worldSize, rng, maxCount)` builds four instanced layers (hero petals 90, mid petals 140, glowing motes 300, near-camera pollen 130, a base total of 660) each scaled by `maxCount/1110`. `main.ts` passes `round(min(300, tier.particleCount) x 0.8)` (20% fewer than the authored 300, which read as too busy); tiers only ever lower it (so `very-low` with 0 draws none). Everything is GPU-animated in the vertex shader (tumble, fall with sway, wrap into a box around the camera, fade at the loop ends). Petal colours are baked from `PETAL_COLORS` at creation; motes use `MOTE_COLORS`.

Caveat: the particle field wraps in `xz` around `uOrigin` and falls along world Y, i.e. it is the flat-world implementation; `uPlanetRadius` is declared but unused in the vertex shader. Away from the planet's top the "fall" direction is not radial.

### Birds (`birds.ts`)

One instanced draw (3 triangles per bird). Every 20-60 s (first flock after 4-12 s) and only when `night < 0.6`, a flock of `max(3, round(maxBirds * U(0.45, 1)))` crosses the sky: a straight line left-to-right or right-to-left relative to the camera, 30-48 units above the player and 28-55 ahead, span 160-220 units at 9-14 units/s, 55% V formation else a loose cluster. Wing flap and bob are in the vertex shader (`uFlap = 9`, `uScale = 3`); alpha fades over the first/last 1/8 of the pass. The flight frame is built from the radial up at launch.

### Clouds (`clouds.ts`)

Instanced voxel-box clusters on a disc of radius 180 in the tangent plane above the player, at heights 70-110, wrapped (torus wrap of the containing square) and faded near the rim; the disc follows the player and is oriented by the local up. Drift accumulates `windDir * dt * 2.2`. One merged geometry per shape variant, shaded top 1.0 / side 0.88 / underside 0.74. `setColors(lit, shade, opacity)` is called each frame from main.ts to tint by time of day (lit = white x1.35 lerped toward the horizon colour, dimmed by night; shade = zenith lerped toward white).

**Texture.** The fragment shader samples two-octave value noise in cloud-local space (`vLocal` = box position plus a per-instance offset), so the pattern rides with each cloud: soft billows lift and sink the per-face shade, tops catch extra light, and alpha thins where the billow field is low (wispy rims instead of a plastic slab).

**Night.** Clouds are unlit and write no depth (the haze pass skips them), so `main.ts` authors their night colour directly: lit tops fall to ~3% of the day value and lean toward a dim moonlit blue-grey, undersides to ~2%.

**Cloud shadows.** Cloud positions are computed in the vertex shader (a wrapped disc in a tangent frame), so the sun's shadow map cannot see them, and its frustum only spans ~120 units anyway. Instead `renderShadow(renderer)` redraws the same instances with a coverage-only material (same vertex shader, MAX blending) into a 256x256 target, from an orthographic camera looking straight down on the disc with `uE2` as screen-up, so texture (x, y) equals disc (e1, e2). The haze pass (`postfx.ts`) casts each surface pixel's world position along the sun direction up to the mean cloud height (`CLOUD_LAYER_H = 90` above the disc centre), converts the hit to disc coordinates and samples coverage with two soft taps. The darkening is `uCloudShadowStr (0.32) x coverage x sunFade x (1 - fog)`, where `sunFade` weakens shadows at low sun. Because it runs on the final image it shades terrain, vegetation and water alike; the shadows have the real clouds' shapes and drift with them. `main.ts` binds the live frame vectors once (they update in place) and calls `renderShadow` each frame while the tier's `cloudShadow` is on *and* the sun is more than about 3 degrees up. The haze pass ignores the map below that, so the extra render-target pass, which is costly on tile GPUs, is skipped at dusk and night. This replaced an earlier world-`xz` noise shadow that was unrelated to the clouds and striped on the planet's flanks.

### Critters (`critters.ts`)

`createCritters(scene, count, sampler, seed, fireflies)`: `count` butterflies (day; `main.ts` passes `0.8 x tier.critters`, 20% fewer) and `fireflies` (night; default `2 x count`, `main.ts` keeps `2 x tier.critters`), each with a ground *anchor*. Anchors are placed within `SPREAD = 14` units (minimum radius 3) of the player on walkable ground using `GroundSampler.groundAt(dir)` (main supplies: `-1` where `columnTop <= SEA_LAYER`, else `grid.surfaceRadius`; up to 4 retries per anchor), and re-sampled on the CPU in a rolling slice so the whole set turns over every `RESAMPLE = 1.1` s. Around its anchor each critter follows a Lissajous wander in the vertex shader (butterflies 1.9-3.1 above ground, bursts of flapping with glides, banked into turns). Butterflies are a body plus forewing/hindwing panels hinged at the body, coloured from `PETAL_COLORS` (assigned at anchor time, so they follow palette switches as anchors refresh); fireflies are additive blinking points that the bloom pass catches. Butterfly alpha is `1 - smoothstep(night, 0.25, 0.5)`; fireflies `smoothstep(night, 0.12, 0.45)`, so fireflies come out at dusk and briefly overlap the last butterflies. Anchors are habitat-weighted: four candidates are scored and the best kept: butterflies by `veg.bloomAt` (flower drifts), fireflies by `0.7 x (1 - wet/WET_MAX) + 0.3 x lushAt` (damp, lush ground by water).

**Butterflies keep to the low, warm land and thin out with altitude.** `main.ts` `butterflyHabitat(dir)` is `(1 - smoothstep(rise, 3, 14)) x smoothstep(warm, 0.35, 0.6)`, with `rise` = ground layers above the sea and `warm = 1 - 1.1 y² - 1.2 rise/24` (terrain.ts's surface-temperature proxy). It feeds two sampler hooks: `butterflyPref` returns `-1` (spot excluded) where the habitat is 0, else `bloomAt`; `butterflyDensity` is the habitat itself, rolled once per placement as the chance the butterfly is present there. The two are separate because a preference only *ranks* the four candidates, so on its own the count never fell. A butterfly with no valid spot (all water, or all excluded) is parked at the planet's centre, hidden, until a later resample finds habitat. On seed 1337 the mean density is 0.55 on the coast (cold high-latitude coasts pull it below 1), 0.36 lowland, 0.05 midland, and 0 from the highland up. Constants: `BUTTERFLY_FULL_RISE = 3`, `BUTTERFLY_MAX_RISE = 14`, `BUTTERFLY_MIN_WARM = 0.35`.

---

## 14. Player

### Camera input (`render/fp-camera.ts`)

- `tangentBasis(up, yaw)`: the single source of truth for movement and view. Reference tangent is world +Y projected onto the plane at `up` (world +X when `|up.y| > 0.9`), rotated by `yaw` about `up`; `rgt = fwd x up`. Returns shared scratch vectors. `scripts/check-controls.ts` verifies W is view-forward and D is screen-right over 500 random orientations.
- `FPCamera`: FOV 72, near 0.02, far from tier. Mouse look via pointer lock (`SENSITIVITY 0.0021`, pitch clamp +/-(pi/2 - 0.05)). Mouse and touch look share `applyLook`: in drone mode the yaw delta accumulates into `_droneMX` (drained by the drone as heading steer) while pitch still applies, so you can look up/down while the drone flies level; mouse Y is deliberately not wired to altitude. `updateRoll(dt)` integrates `roll` from Q/E and the touch ⟲⟳ axis (`touchRollAxis`) at 1.2 rad/s; `main.ts` calls it while drone or fly is active and zeroes `roll` on foot. `updateSphere` (fly) and the drone camera apply it with `rotateZ`.
- `paused` (setter clears held keys, jump edge, `touchAltAxis` and `touchRollAxis`): while true, `keydown` is ignored, `getWishSphere` returns zero, `getJumpEdge` returns false, `isKeyDown` returns false, and touch look is dropped. Pausing is *input-only*: the world, day cycle, drone auto-cruise, dog and effects keep updating by design.
- `getWishSphere(playerDir)`: zero when drone-active, paused, or neither pointer-locked nor touching. Keyboard (WASD/arrows) or joystick (analogue, magnitude <= 1) combined on `tangentBasis(playerDir, yaw)`.
- `updateSphere(dt, dir, groundRadius, speedFraction, grounded)`: skipped while `droneActive`. Head bob `sin(phase)*0.022*speedFraction` at 2.2 Hz when grounded and moving; `camera.up = dir` (so roll is correct anywhere on the sphere); looks along `fwd*cos(pitch) + dir*sin(pitch)`.
- Altitude input for drone/fly: `drainDroneAltDelta(dt)` returns m/s: Space/C (+/-) and touch axis x 13.2 m/s, plus scroll delta converted to a rate (`delta/dt`) so the caller's `altitude += rate*dt` restores the exact scroll offset.

### Walking (`player/controller.ts`, `SphereController`)

State: `dir` (unit direction from centre), `groundRadius` (eye radius), `verticalVelocity`, `isGrounded`, `speed` (0..1 for bob).

| Constant | Value |
| --- | --- |
| `GRAVITY` | 28 |
| `JUMP_VEL` | 10.5 |
| `WALK_SPEED` / `SPRINT_SPEED` | 9 / 18 |
| `EYE_HEIGHT` | 1.75 |
| `MAX_STEP` | 1.1 |

| `CLEARANCE` | 0.3 (eye to any blocked neighbour's face) |
| `STAND_CLEAR` | 2.2 (feet above a bush/cactus top to pass over it) |
| `CANOPY_STEP` | 2.1 (step-up from foliage onto foliage; rises over `MAX_STEP` are a small auto-hop) |

Per update: the surface under `dir` is `standR` = `grid.standTop` from the feet + `MAX_STEP` down. Grounded when within 0.05 of it; jump sets vertical velocity; gravity applies when airborne; the radius is clamped to the surface. Because the surface is looked up from the feet, **floating islands are walkable**: on one you stand on its top, walking off its edge drops you, and walking beneath one still finds the terrain.

**Canopies.** Leaves are ground only *from above*: `standTop(..., leavesBelow = feet layer)` counts a leaf block below the feet, never one at body height. So walking under or into a canopy is unchanged (walk-through), but once you are on a tree crown or a bush top (`onCanopy`: a sway block right under the feet, refreshed each update) it holds you, and you can walk across onto neighbouring crowns and bushes. Crowns and bush mounds are voxel **domes** that rise ~2 layers a column toward the middle, so with the terrain step (`MAX_STEP 1.1`) a walker on a canopy was walled in uphill and couldn't move forward. On a canopy, foliage up to `CANOPY_STEP = 2.1` higher is a step (taken as a short automatic hop rather than a 2-unit camera snap); rises onto non-foliage keep `MAX_STEP`. `onCanopy` is sticky across a step: stepping from foliage into a column whose foliage is at feet/body height keeps it on, so the climb applies instead of sinking into the leaves. The "no stepping onto a bush" rule is waived on a canopy (it's for stepping out onto one from the ground), and ground clutter (rock spill marks) is ignored when the footing is foliage. Measured on 200 real crowns x 8 directions: stuck directions 28 -> 6 (all a conifer trunk through the top), none stuck all round; bush tops 47 -> 10 (real walls and rocks on the ground). Trunks poking through, cacti, clutter and walls still block. Walking off the canopy's edge drops you to whatever is below.

Horizontal: `wishDir` is projected onto the tangent plane and advanced as an arc step `speed*dt/groundRadius`. The destination column must pass `blocked()`, otherwise the move is reverted and `speed` set to 0.

**`blocked(column)`, the one rule for "can the walker stand here"** (used by moving and by the clearance below):

| Blocks | Rule |
| --- | --- |
| Cliffs, terrace walls | surface more than `MAX_STEP` above the feet |
| Tree and dead trunks, bushes and shrubs (solid sway voxels), cacti | any at body height (feet layer and the one above), measured where the feet *will be* after the step |
| A bush or cactus as the column's ground | blocks unless the feet are `STAND_CLEAR` above it: no stepping out onto a bush top a terrace down |
| Overhangs | any solid block at head height (cliff lip, island underside) |
| Tall shrub, yucca, dry scrub (sprite plants) | their block's `obstacleH`, unless the feet are above it (a jump clears scrub) |
| Boulders, tors, standing stones, logs | the vegetation layer's per-column obstacle height (`obstacleAt`, see section 7), same jump rule |

The obstacle definitions (`isBodyObstacle`, `clutterHeight`) live in `player/walk-rules.ts` and are shared with the dog's pathfinder (section 15).

Walk-through: only small ground plants and flowers: grass, flowers, ferns, moss, lichen, tall grass, reeds, mushrooms, pebbles, lily pads, low cobbles and slabs (under `OBSTACLE_MIN_H = 0.2`). Reeds are deliberately walk-through so river banks stay reachable. Obstacles are column-granular, so a boulder fills its ~1.8-unit column.

**Clearance (`keepClear`).** After moving, the eye is clamped inside its column so it stays `CLEARANCE` from the face of every blocked neighbour: 4 sides, then 4 corners (a blocked diagonal is kept `CLEARANCE` from the shared corner point, pushed out radially, so you slide round it; the old "shallower axis" clamp pushed along the forward axis whenever you hugged a side, pinning you beside an open column, e.g. on pink bush tops), in the face's continuous column coordinates, with neighbours across cube seams via `crossFaceUV`. The camera's near plane is 0.02 with frustum corners ~0.035 from the eye, so closer than that a wall is clipped and you see through it. The previous rule (block if the column one *step ahead* is a wall) depended on approach angle and frame rate: a 45° approach reached 0.001 from a cliff at any frame rate, which is how cliffs and river banks became see-through. Measured now: >= 0.315 at every angle and rate.

`snapToDir(dir, grid, fromRadius?)` places the walker: with `fromRadius` (leaving drone or fly) it stands on `standTop` below that height, so landing over a floating island lands **on** it; without (teleports, spawn) it uses the planet-connected ground. `scripts/check-walker.ts` guards clearance, obstacles, island landing, canopy walking and dome steps, and that a blocked diagonal never pins you beside an open column.

### Drone (`player/drone.ts`)

`createSphereDroneMode()` returns an object with `enter, exit, beginLanding, update` plus `active, landing, altitude, dir, heading`. Always cruises forward (a cinematic drone): base `DRONE_SPEED = 18` m/s (`DRONE_SPRINT_SPEED = 45` with Shift); W doubles it, S stops it. Yaw = mouse X / touch drag X (radians, from `_droneMX`) plus A/D x 1.2 rad/s about `dir`; position advances as an arc about `dir x heading`. Pitch and roll are view-only (`DroneInput.pitch` / `.roll` from `fpCam.pitch` / `fpCam.roll`), as in planet-explorer: the drone keeps flying level. Vertical: Space/C/scroll (`drainDroneAltDelta`, m/s) raise or lower a `hoverHeight` target (reset to `HOVER_HEIGHT = 14` on `enter`, floor `MIN_CLEARANCE`); a P-controller (`TERRAIN_FOLLOW_GAIN = 3`, clamped to +/-`DRONE_VSPEED/2`) pulls toward `terrainAlt + hoverHeight`; floor is terrain + `MIN_CLEARANCE (1.5)`, ceiling `PLANET_RADIUS + SHELL_DEPTH + 50`. Landing (`L` or `beginLanding`) lerps altitude toward the surface at rate 3 and deactivates within 0.6 of it. `enter` lifts `ENTER_LIFT = 8` above the current eye radius and picks an initial heading perpendicular to `dir`. Camera: position radial, `up = dir`, look along `heading*cos(pitch) + dir*sin(pitch)`, then `rotateZ(roll)`. Note the drone uses `columnTop` for its floor, so it rides over tree canopy.

### Fly (`player/fly.ts`)

`createSphereFlyMode()`: free flight; `wishDir` arcs on the sphere at `FLY_SPEED = 24` (`FLY_SPRINT = 63`) m/s; vertical from `drainDroneAltDelta`. Terrain floor `columnTop + 1 + FLOOR_CLEARANCE (1.75)` with descent smoothed (`FLOOR_DROP_RATE = 8` m/s) so cliffs do not snap; auto-climb probes `LOOK_AHEAD = 6` arc-metres ahead and raises altitude by up to `AUTO_CLIMB_RATE = 14` m/s if terrain ahead is higher. The camera orientation is then set by `fpCam.updateSphere` (mouse yaw/pitch apply, up = `fly.dir`).

### Mode cycling and handoff (`main.ts`)

`cycleMode()` (F / touch cycle button): fly -> walk (`exitFly`), drone -> fly, walk -> drone. `land()` (L / touch land): drone -> `beginLanding` (descends to `columnTop`, which includes an island or canopy top, then the controller snaps down from the drone's height: `snapToDir(drone.dir, grid, PLANET_RADIUS + altitude + 1)`, and pointer lock is re-requested); fly -> `exitFly` (immediate: `controller.snapToDir(fly.dir, grid, fly.groundRadius)`). Both land on a floating island when over one, and on a tree's crown when over a tree. Drone -> fly preserves the in-air position (`fly.enter(drone.dir, drone.altitude + PLANET_RADIUS)`) rather than snapping to the ground first. While airborne the streamer, map and critters follow the active mode's `dir`.

---

## 15. Dog (`player/path.ts`, `player/dog.ts`)

### Pathfinder (`createSpherePathfinder(grid, opts)`)

Column-grid A*. Nodes are surface columns `(face, u, v)`; neighbours are the 8 surrounding columns, crossing cube seams through `crossFaceUV`. Options: `maxUp = 2`, `maxDown = 4`, `seaLayer = 11` (the dog passes `DEEP_WATER = 10`), `maxNodes = 20000`.

- Walkability (`groundOf`): the column's top must be above `seaLayer` and not water. Obstacles use **the player's walk rules** (`player/walk-rules.ts`, shared so the two can't drift apart): body obstacles (`isBodyObstacle`: trunks incl. cacti, bushes, cacti) are impassable; clutter (`clutterHeight`: sprite plants with `obstacleH`, rocks and logs from `opts.obstacleAt` = `veg.obstacleAt`) is impassable unless at most `opts.jumpClear` high. A leaf (`sway`, not solid) top means canopy, so the ground below (`groundColumnTop`) is used unless a body obstacle is there. Small plants and flowers never block.
- Jumping: the dog passes `jumpClear = DOG_JUMP_CLEAR (0.6)`, so dry scrub (0.45), logs and small rocks are crossed; tall shrubs (1.0), yucca (1.1), big boulders and voxel obstacles are routed round. While following the route, if the next waypoint holds clutter (`clutterOf`), the dog aims for the column beyond it and clears it on the terrace-hop parabola raised to `clutter + JUMP_MARGIN (0.3)`, so it never lands inside a rock. (The player clears clutter by jumping too: up to ~1.9 units.)
- Step rule: `canStep(from, to)`: `to >= 0`, `to - from <= maxUp`, `from - to <= maxDown`. Diagonal moves additionally require both orthogonal neighbours to be steppable (no corner cutting).
- Cost: 1 (orthogonal) or sqrt 2 (diagonal), plus `0.35` per layer climbed (prefers level routes).
- Heuristic: same face -> octile distance `max(du,dv) + (sqrt2 - 1)*min(du,dv)` (exact on an obstacle-free 8-way grid); different face -> great-circle angle x `COLS_PER_RAD_MIN` (columns per radian at the narrowest, face-edge, column width, so it never overestimates and stays admissible).
- Incremental: `start(from, to)` resets state (fails immediately if either end is not walkable), `step(budget = 400)` expands up to `budget` nodes and returns `'searching' | 'found' | 'failed'`. All storage is preallocated typed arrays sized `maxNodes*8 + 8` (binary min-heap on f, `closed`, `g`, `parent`, `colKey`), plus a `Map` for column key -> node id, so a search creates no per-node garbage. `failed` when the heap empties or `maxNodes` expansions are reached.
- `path` (start column first) is valid when `state === 'found'`.

`scripts/check-dog-path.ts` asserts routing around a wall, avoidance of water and a trunk, climbing a 2-layer terrace, failure on a 6-layer cliff (rise and drop), and that long routes need more than one 400-node step.

### Behaviour (`createSphereDog(grid, scene, spawnDir)`)

| Constant | Value | Role |
| --- | --- | --- |
| `DEEP_WATER` | 10 | Layers <= 10 are unwadeable (the sea surface is at 11.5, so layer-11 shallows are wadeable, as for the player) |
| `HEEL_DIST` | 4 / PLANET_RADIUS rad | "At heel" if within this angle... |
| `SAME_LEVEL` | 0.6 | ...and its ground height is within this of the player's |
| `HEEL_SIDE` / `HEEL_AHEAD` | 1.5 / 4.0 | Heel spot: player's right, ahead (+1.5 while the player is walking) |
| `TELEPORT_DIST` | 45 / PLANET_RADIUS rad | Beyond this it reappears and runs in |
| `STRANDED_DIST` | 8 / PLANET_RADIUS rad | Unreachable and farther than this -> reappear; closer -> wait and re-plan |
| `TROT_SPEED` / `RUN_SPEED` | 8 / 22 m/s | Run (faster than sprint 18) when more than `RUN_COLS = 10` waypoints remain |
| `SEARCH_BUDGET` / `SEARCH_MS` | 400 / 0.8 ms | A* nodes per frame, and a time cap on them (`router.step(budget, maxMs)`, checked every 16 expansions). The node budget alone let one call take up to ~20 ms on desktop where a search spread over awkward terrain; capped, the dog's worst frame is ~1.3 ms |
| `REPLAN_DRIFT` / `REPLAN_EVERY` | 2 columns / 1.5 s | Re-plan when the heel spot drifts or on a timer |
| `HOP_SLOWDOWN` / `HOP_HEIGHT` / `STEP_EASE` | 0.65 / 0.7 / 12 | Terrace hop speed factor, arc height, vertical easing |
| `APPEAR_AHEAD` / `APPEAR_SIDE` / `RUN_IN_AHEAD` | 4.5 / 1.6 / 12 | Where it appears (in view of the camera) |

Logic per frame (when not sitting): if farther than `TELEPORT_DIST` from the player, `appear(...)` ahead of the camera (several candidate spots tried so it never lands in the sea) and run in. Compute the heel spot in the player's tangent frame (`frameAt`, using the camera's forward flattened). Re-plan from its column to the heel spot when the goal has drifted more than 2 columns, every 1.5 s, or if idle away from heel. A search runs up to `SEARCH_BUDGET` nodes or `SEARCH_MS` per frame. On `failed`: first fallback is to plan toward the player's own column; if that fails too, it reappears (only if farther than `STRANDED_DIST`) or waits. Movement follows waypoints one column at a time with an arc step; when the next column is more than 0.5 higher it starts a hop (slower, parabolic height `sin(pi*hop)*HOP_HEIGHT` between the two terrace radii). Height otherwise eases to `surfaceRadius`; columns with no ground (unloaded/empty) borrow the player's ground radius. Sitting freezes movement (`toggleSit`, key X).

Model: a handful of `BoxGeometry` meshes (coat `0xe8c9a0`, patch `0x8a5a3c`, nose `0x2a1d18`): body, saddle patch, head group (muzzle, nose, ears), four legs, tail. Origin at the feet, +Z is the nose. Orientation: `mesh.up = dir`, looks toward the next waypoint while moving, else toward the player. Animation: leg swing `sin(gait)*0.6*moving` on diagonal pairs, tail wag `sin(2.2 gait)*0.6`, head bob, and a sit pose (body pitched -0.45 rad, hind legs lowered). `mesh.updateMatrixWorld(true)` is called manually because main.ts disables scene matrix auto-update (`scene.matrixWorldAutoUpdate = false`).

---

## 16. Controls, UI and map

### Input implementation

The user-facing key and touch bindings are in [README.md](README.md). Implementation notes:

- Key handlers live in `main.ts` (actions), `fp-camera.ts` (movement, jump, look, altitude axis), `pause.ts` (Esc) and `touch-controls.ts` (buttons call the same action functions as the keys).
- F, L, M, G and X work without pointer lock; B and `[`/`]` require `canAct()` (pointer-locked or touch). `[`/`]` step the time of day by 0.125 (3 h).
- The cycle button's icon shows the mode a tap switches *to* (`touch.update`); the land button is visible only while airborne.
- The settings file's header mentions tilde/backquote, but no such handler exists; the panel opens from the gear button (and Escape closes it).

### Touch controls (`ui/touch-controls.ts`)

Active only when `isTouchDevice` (`ontouchstart`/`maxTouchPoints` *and* `(pointer: coarse)`; plain `maxTouchPoints > 0` is true on many touchscreen-less Windows laptops). Pointer lock is requested only for mouse input (`e.pointerType === 'mouse'` in `FPCamera`; the boot-screen tap skips it on touch devices). On browsers that support pointer lock on touch hardware, a lock grabbed by a touch hijacks the touch stream and breaks swipe-look and the joystick. Otherwise a stub with no-op callbacks is returned. Components: nipplejs dynamic joystick in a left-half zone (size 110) feeding `fpCam.setTouchMove`; swipe-look from touches starting on the right half of the canvas (`LOOK_SENSITIVITY = 0.004` rad/px, per-touch id tracking); a column of 12 circular buttons (60 px, 46 px at height <= 560 px). Hold buttons (jump/ascend, descend, sprint) set `touchAltAxis` / `touchSprint`; tap buttons use `touchend`. `update(droneActive, landing, flyActive)` shows the land button when airborne and sets the cycle button's icon (walk 🚶 / fly ✈ / drone 🚁). Pause and map overlays sit at z-index 45 and 20 respectively; the button column is at 21 so the map can be closed.

### Pause (`ui/pause.ts`)

Esc toggles; shows Resume and Map buttons and an adaptive binding list (keyboard or touch tables). Opening sets `fpCam.paused = true` (remembering the previous value); closing restores it. Clicking the backdrop or Esc closes; M while open closes and toggles the map.

### Settings (`ui/settings.ts`)

Stored under `localStorage['VoxelWorld.settings']` with `_version = 4`. Defaults: `inkWidth 0.0925` (shown as 1.85 px = value/0.05), `zoomMin 50`, `zoomMax 120`, `fogEnabled true`, `fogStart 420`, `loadRadius 22`, `shadowResolution 3072`, `planetRadius 350`, `daySpeed 1`, `windStrength 0.4`. Values are clamped on load (`clampAll`) and save. Migration: values stored at former defaults (`loadRadius` 5, 12 or 16, `shadowResolution` 4096, or the previous ink default) are carried to the new default when the stored `_version` is older.

Wiring that works at runtime: seed field (reload with new seed), palette select (`onPaletteChange`), fog toggle and distance (`atmo.setFogEnabled`, `atmo.setAerialD`), shadow resolution (`atmo.setShadowResolution`), day speed (`dayNight.dayLengthSeconds = 1200 / speed`), and load radius (`streaming.setLoadRadius`). The slider range is 3..22, but the streamer clamps to the tier's `streamRadius` as its ceiling (`setLoadRadius` takes `max(3, min(maxRadius, round(r)))`), so the displayed status ("N chunks, M loaded, K queued") shows the effective value. Opening the panel sets `fpCam.paused` (restored on close). See section 18 for sliders whose targets are not wired in the current `main.ts`.

### Map (`render/map.ts`)

`createSphereMap(grid)` bakes a 1024x512 equirectangular image (longitude `atan2(z, x)`, latitude `asin(y)`) by sampling the grid per pixel: ocean (`columnTop <= SEA_LAYER`) coloured `shoal`/`shallow`/`deep` by depth below sea level (<2, <6, else), land by the ground block's `mapColor ?? top ?? side` (using `groundColumnTop`, so sky islands don't paint over the land), tinted 45% toward the leaf colour under a canopy, then hill-shaded. Before sRGB encoding every pixel is graded in linear space (`MAP_EXPOSURE = 0.82`, `MAP_SATURATION = 1.15`): raw block tops are colours at full flat light, while in-game every surface is shaded by sun, AO and haze, so the ungraded map looked white-washed next to the world. The sea is not lerped toward the haze (that made it pale once the sky turned bluer). `rebake()` is called after palette switches. `main.ts` calls `update` only while the map is open: the redraw is a 2 MB `putImageData` plus labels, and ran every frame while hidden. Each frame it draws, in order: landmark badges (a circle in the kind's `LANDMARK_COLOR` with a dark rim and glow; the kind's glyph forced to white by temporarily overriding `fillStyle`/`strokeStyle`), always-on name labels on dark pills (each tries below then above its badge and is skipped if it would overlap an earlier label or the reserved box around the player), the player marker **last** so it is always on top (bright orange `#ff8c1a` arrow, 20 px, with a glow and a dark rim; an 8 px dot when stationary), and an N/E/S/W compass in the top-right corner (fixed: the equirectangular map is always north-up). Hover tooltips show `name · kind`. Displayed at 971x486 CSS px, max 90vw/90vh; on touch the map closes on tap.

### HUD (`ui/hud.ts`)

Title that fades after ~3.2 s, a time-of-day chip (`HH:MM`, sun/moon icon switching at 06:00 and 20:00), an altitude chip (`up N m`, shown only in drone mode via `drone.altitude`), keyboard shortcut hints for X, M and Esc (hidden on narrow or coarse-pointer screens), and a settings button (made visible after the boot overlay is dismissed). `toggle()` (G) hides or shows the whole HUD root. `announce(name)` exists but is not called.

### Boot screen (`index.html`, `styles.css`)

**Theme.** Every UI surface (boot screen, pause, settings, HUD, locations, map tooltip, touch buttons) reads the CSS variables at the top of `styles.css`, so the look is changed there: `--bg`, `--ink`/`--ink-soft`/`--ink-faint`, `--accent` (antique brass) and `--accent-2`/`-3`, `--panel`/`--panel-raised`/`--panel-hover`, `--line`/`--line-strong`, `--tint`/`--tint-strong`, `--shadow`, `--radius`/`--radius-sm`, and `--font-body`/`--font-display`. Both fonts are Inter (loaded in `index.html`). `--gold`/`--gold-bright` are kept as aliases of the accent. The panels inject their own CSS from their TS modules but use only these variables.

`#boot` overlays the page until dismissed. The emblem is two CSS 3D cubes (`.ls-cube`, `preserve-3d`, parent `perspective: 320px`, faces `translateZ(var(--s) / 2)` after the appropriate `rotateX/Y`): a 72px brass wireframe spinning via `@keyframes ls-voxel`, and a 26px solid brass cube (`.ls-cube--inner`) counter-rotating inside it via `ls-voxel-rev`. Behind it, `.ls-bg` draws a navy radial sky, a star field (`::before`) and a faint graticule grid (`::after`). A progress bar (`.ls-bar span` width = progress) and the label (`.ls-controls`, "Step i of n: label" from `BOOT_STEPS`) are driven by `setProgress` in main.ts. On first frame the label is replaced by the control hints, `.ready` is added, and a click handler dismisses the overlay (`.dismissed` then `.gone` on `transitionend`), shows the settings button and requests pointer lock. Failures (`fail(msg)`) write to `.ls-sub` with the `error` class and reset the bar.

### Landmarks (`world/landmarks.ts`)

`buildSphereLandmarks(grid, rng)` runs after terrain and returns `LandmarkRecord[]` (`kind`, unit `dir`, `name`, optional `sky`).

**Monolith ring** (after planet-explorer's): nine slabs on a radius-13 circle, each 2 wide and 1 deep with its long side along the ring's tangent (so its face looks at the centre), 8-12 high, sunk one layer into the ground, half of them leaning one block at the top, capped in the ring's accent colour, with a glowing altar at the centre. No lintels.

**Sky islands vs mountains.** Island caps sit at layers `SKY_MIN_L = 46` to `SKY_MAX_L = 78`, and the tallest peaks now reach about layer 55. So an island spot is skipped if the ground anywhere within 10 columns climbs above layer `SKY_GROUND_MAX = 28`; otherwise a mountain could reach into the island. `check-islands.ts` asserts the ground under every island stays below it.

**Kinds (11):** twisted spire, obelisk, monolith ring, tombstone field, floating biosphere, ancient well, ruined arch, stepped ziggurat, ruined watchtower, crystal grove, old aqueduct.

**Placement.** `LANDMARK_TOTAL = 27` are dealt round-robin to the faces (4-5 each) at random land columns (margin 10, not water, >= `MIN_SEP = 20` apart on a face, up to 1,200 attempts per face). Kinds come from shuffled decks across the whole planet, so every kind appears before any repeats: two full decks plus five, i.e. each kind 2-3 times. Before building, `clearAround` removes trees, bushes, cacti and ground cover within a per-kind radius (`CLEAR_R`, 16 for the ring), which also keeps structures off the canopy.

**Materials.** Each landmark kind is built from the natural stone that suits it (`KIND_STONE`, rendered by `patRock`): spire and biosphere basalt, obelisk dark marble, ring marble, tombs and arch slate, well and tower granite, ziggurat and aqueduct sandstone, crystal grove quartzite. `rockBlock(name, style, look, tintWith?)` makes a stone block in one line and can be reused by any prop. Each kind has `BODY[kind]` (the stone), `ACCENT[kind]` (the same stone shot with the kind's `LANDMARK_COLOR`, shared with the map badges) and `GEM[kind]` (emissive, radial sunburst, catches bloom, casts shadows). Gems cap spires and obelisks, sit at the ring's altar and tomb field's memorial, glow in the well, key the arch, light the tower's window and crown, and tip the biosphere's drips; the crystal grove is made of them. There is no brick anywhere on a landmark (the old coursed masonry and `patMasonry` were removed).

**Sky islands.** `SKY_ISLANDS = 10` extra floating islands are placed anywhere (over land or sea), >= 60 columns apart per face, at cap layers 46-78 (above every peak, below `SHELL_DEPTH` with their trees): an inverted cone of masonry under soil and grass with a lumpy 12-sector outline, glowing drips, and 1-3 trees. Recorded as `kind: 'biosphere', sky: true`. `groundColumnTop` ignores them (section 2); `scripts/check-islands.ts` asserts it.

**Names** (`core/names.ts`, ported from planet-explorer). One themed pool of 18 per kind plus `island` for sky islands (12 pools, 216 names, none shared). Each pool is shuffled once per planet with the landmark RNG and dealt in order, so every name is distinct and stable for a seed. `scripts/check-names.ts` asserts every kind has a pool, no name repeats across pools, and every landmark on two real seeds has a distinct name from its own pool.

### Locations panel (`ui/locations.ts`)

Ported from planet-explorer's 📍 Locations panel (lil-gui there; plain DOM here, so no new dependency). A `<details>` pill at top left (z-index 19, under the boot overlay, so it appears after entry); open, it is 200 px wide with a collapsible section per kind (colour swatch, count) and one 22 px row per named place (34 px on coarse pointers). Panel events don't propagate to the canvas, so clicks never grab pointer lock; buttons blur after use so WASD isn't captured. G / ☰ toggles it with the HUD; hidden by default on touch.

`teleportTo(record)` in `main.ts` **preserves the current mode**: it notes walk/drone/fly, leaves any air mode, snaps the walker a few columns off the structure (6 for ground landmarks, 14 for sky islands) along a tangent so the ground radius there is known, sets yaw to face the target (`-atan2(dot(toTarget, rgt), dot(toTarget, fwd))` on `tangentBasis`; pitched up 0.35 for sky islands), then re-enters the same mode there (`enterDrone` / `enterFly`). The streamer is filled synchronously so the first frame isn't empty; the dog reappears at heel by itself (it runs in when beyond `TELEPORT_DIST`).

---

## 17. Checks and tooling

`package.json` (ESM, Node >= 23.6 for native TypeScript stripping):

| Script | Command | Purpose |
| --- | --- | --- |
| `dev` | `vite --port 5161 --strictPort` | Dev server at `http://localhost:5161/voxel-planet` (base path `/voxel-planet/`). `vite.config.ts` lists port 5170 but the script flag wins |
| `build` | `tsc --noEmit && vite build` | Typecheck then production bundle (`target es2020`, `three` split into its own chunk) |
| `typecheck` | `tsc --noEmit` | |
| `preview` | `vite preview --port 5161` | |
| `check` | nine node scripts (below) | Sanity checks |
| `format` | `prettier --write "src/**/*.{ts,css}" "scripts/**/*.ts" vite.config.ts index.html` | Prettier config: 4-space tabs, single quotes, trailing commas, 120 columns |

`npm run check` runs, in order:

1. `node scripts/check-controls.ts`: for 500 random up vectors and yaws, `tangentBasis`'s `fwd`/`rgt` match a real `PerspectiveCamera.lookAt` frame (W = view-forward, D = screen-right).
2. `node scripts/check-tiers.ts`: `classifyGpu` over 34 real renderer strings (desktop discrete/iGPU/Arc, old GTX/MX/RX parts, SwiftShader, Adreno/Mali/Xclipse/Apple mobile, an iPad reporting 4 cores, low-memory phones, no WebGL2).
3. `node --import ./scripts/ts-resolve.mjs scripts/check-dog-path.ts`: pathfinder scenarios on a hand-built patch (wall, water, trunk, terrace, cliff, incremental search), plus the shared walk rules: a tall-shrub and bush wall is routed round, low scrub and a 0.3 rock are jumped (and scrub blocks a pathfinder without `jumpClear`), a 1.5 boulder blocks.
4. `check-trees.ts`: generates seed 1337 and fails if leaf or bark voxel counts collapse, or if any of the five bark styles is missing from the planet.
5. `check-rivers.ts`: generates seed 1337; asserts at least 2,000 fresh-water columns and that no water column's top is above a dry neighbour's ground (the "carved, never floating" rule).
6. `check-islands.ts`: under all ten sky islands the walkable ground is the terrain, not the island.
7. `check-names.ts`: name pools cover every kind, no shared names, and every landmark name is distinct.
8. `check-walker.ts`: on seed 1337, the walker keeps >= 0.1 from cliff faces at 60 Hz / 45°, 240 Hz / 45° and 144 Hz / 8°; bushes and trunks block while small plants don't; landing from above stands on all ten sky islands, and a teleport under one stays on the terrain; landing over a tree stops on its crown and you can walk across it; from a bush top you can step onto the next bush; on a canopy, a neighbouring foliage top 2 layers higher is climbed, not a wall. Hugging a side of a bush top with the column ahead open and the diagonal blocked, you still walk forward (the old corner clamp pinned you there).
9. `node scripts/check-sky-frame.ts`: JS replica of `_toSky` maps `up` to +Y and keeps horizontal directions on the horizon; also greps `sky.ts` for the exact axis line so a shader change forces an update here.

`scripts/ts-resolve.mjs` registers a `node:module` resolve hook that retries extensionless relative specifiers (`'./palette'`, as Vite allows) with `.ts`. `check-dog-path.ts`, `check-trees.ts`, `check-rivers.ts`, `check-islands.ts` and `check-names.ts` need it because it imports `src/core/voxel.ts` and `src/player/path.ts`, which import siblings without extensions; the other checks import files whose own imports are fully resolvable (or only external modules). Deployment: `.github/workflows/deploy-pages.yml` builds with Node 20 and publishes to GitHub Pages on push to `main`.

---

## 18. Debug hooks and known gaps

### `window.__game` and `window.__fps`

`window.__game = { scene, renderer, fpCam, world, controller, post, atmo, dayNight, tier, dog, blocks: BLOCKS }`. `window.__fps` is a rolling average updated every 0.75 s (shown in the settings panel). Query parameters: `?seed=`, `?palette=`, `?tier=`, `?capture=1` (enables `preserveDrawingBuffer`), `?shadow=<px>` (diagnostic override of the default shadow resolution constant in `lighting.ts`).

### Behaviours worth knowing (verified in code, not necessarily intended)

- Settings sliders for outline width, camera near/far (`rig.setZoomRange` is a stub) and planet radius are persisted but have no effect: `main.ts` passes `world: { streaming }` only, so `world.meshes`, `world.allPlanetUnis` are absent. Wind strength is read once at startup from storage; moving the slider afterwards does not change `_windBase` for the same reason.
- `uWaterMap` is never assigned (`setVoxelWaterline` referenced in a comment does not exist), so the voxel shader's waterline ink stroke samples an unbound sampler and draws nothing. The `uWaterLevel`/`uWorldSize` constants are flat-world leftovers.
- `SCRUB_DRY` plants are placed in deserts but `drawPlant` has no case for them, so nothing is rendered.
- `particles.recolorPetals()` is not called on palette switch, so petal particles keep their original colours until reload. Butterfly colours do refresh.
- The bloom pass is constructed with hard-coded `0.22 / 0.9 / 1.25` but `onPaletteChange` overwrites them with `GRADE.bloom` values after any palette switch.
- Tier fields `waterSubdivision` and (above 300) `particleCount` are declared but do not drive geometry: the sea sphere uses 128/64 segments by tier name (it is only a carrier for per-pixel waves now), and particles are capped at 300 in `main.ts`.
- The world-space sun arc (`sunDir`) is not in phase with the clock keyframes: `sunDir.y` is ~0.96 at 06:00 and negative from ~11:30. Lighting that reads `sunDir.y` (`uSunAmbient`, the haze sun glow, the crepuscular visibility test) therefore disagrees with the sky's time of day; the snow glow uses the keyframed intensity to avoid it. Re-phasing the arc (`a = (t - 0.25) * 2pi`) would fix all of them but changes every lighting angle.
- The dog's pathfinder uses the planet-connected ground, so it can't follow you onto a floating island (it reappears at heel when you come back down). It also hops 2-layer terraces, which the player can only climb by jumping.
- `low` tier: Chrome on Windows logs two HLSL warnings from three.js's own `FXAAShader` (`gradient instruction used in a loop`, `potentially uninitialized variable (f_ApplyFXAA)`). Harmless, and not from this project's shaders.
- `WATER.level` (24.35) and `FOG.near/far/...` are legacy constants from the flat world; the sea level used everywhere is layer 11.
- The default `LIGHT.sunDir` in `palette.ts` is only an initial value; `DayNight` overwrites it through uniforms each frame.
