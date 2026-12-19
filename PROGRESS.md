# Progress and TODOs

The WebGL viewer (`/`) is the visual reference. The WebGPU workbench (`/gpu/`) is the path that
should match it and then go further. This file records what is done, how it was checked, and
what is left. Newest work first.

## 2026-12-19 · Claude Code session, batch 3: butterfly prop, deterministic captures, shared rules

### Shorekeeper's butterfly in the workbench

- `npm run assets:gpu` (and the Vite dev middleware / build) compiles each prop in
  `src/config/props.js` to `assets/gpu/props/<char>/<name>.glb`: the prop's own skeleton, its
  material groups, four UV sets and its clip (`B_stand1`, renamed `prop`).
- `src/config/butterfly.js` resolves the two UE material instances (`MI_<name>.json` body,
  `MI_<name>_2.json` glow) into plain data: defaults merged with the exported vectors and
  scalars, texture paths per slot, enabled features, blend state, and the hand-tuned
  interpretation constants. The WebGL helper (`src/helpers/shorekeeper-butterfly.js`) and the
  catalog (`profile.props`) both use it, so the parameters exist once.
- `gpu/shaders/fx.wgsl` ports the GLSL effect shader (UV selection and transforms, refine,
  second layer, mask, dissolve and burn front, toon body, unlit glow with Fresnel rim,
  shoulder and grade); `gpu/src/props.ts` samples the textures in TSL, attaches the prop's
  `Root` to `Bone_Piao082_R` with the WebGL transform and plays its clip. Props draw only in
  the color pass.
- Shorekeeper: IoU 0.957 → 0.997, mean Δ 2.98 → 1.50 (table below).

### Captures are deterministic now (both renderers)

- WebGL: `isSmthLoading` clears before `playAnim` has fetched the clips, so a capture under load
  could run before the hair clip (Iuno, Shorekeeper) played. `__capture` now waits for the
  profile's clips and for `onModelReady`, and seeks prop clips to 0 (`seekProps`).
- WebGPU: three r187 recomputes bone matrices once per animation frame (`nodeFrame.frameId`),
  not per render call. `capture()` reset the mixer and drew in the same frame as the last tick,
  so skinning used the last tick's pose. It now waits two animation frames after the reset.
- Two consecutive runs now give pixel-identical frames on both sides. Earlier full-run numbers
  in this file were affected by both races (Iuno 4.1 vs 2.7 alone, Augusta 5.6–6.6).

Current numbers (600 px, light 22°, day palette, bloom on; deterministic, repeat runs identical):

| Profile | IoU | Mean Δ | Δ>24 | Luminance WebGL → WebGPU |
|---|---|---|---|---|
| Iuno | 0.997 | 2.32 | 2.1% | 107.6 → 107.3 |
| Galbrena | 0.994 | 1.38 | 1.2% | 92.0 → 92.1 |
| Galbrena-2 | 0.996 | 1.56 | 1.7% | 134.1 → 134.2 |
| Denia | 0.997 | 1.82 | 1.9% | 129.3 → 129.3 |
| Denia_2 | 0.996 | 2.05 | 2.3% | 107.4 → 107.3 |
| Denia_3 | 0.997 | 1.30 | 1.6% | 136.5 → 136.6 |
| Denia_4 | 0.997 | 1.40 | 1.8% | 142.5 → 142.5 |
| Augusta | 0.997 | 3.71 | 3.8% | 112.2 → 111.6 |
| Shorekeeper | 0.997 | 1.47 | 1.3% | 129.7 → 129.6 |

(Includes the Fresnel fix below; before it Augusta was 5.38, Denia 2.27, Denia_2 2.53,
Denia_4 2.12.)

### Augusta: the gap was not bloom

- Bloom matches on the model: the bloom images (bloom on minus bloom off) of both renderers
  differ by 0.75/255 on average and carry the same energy (WebGPU/WebGL 0.99). The WebGPU halo
  fades out about 80 px from the silhouette in PNG exports only: the composite cuts faint glow
  alpha on purpose (`bloom.composite`), and the transparent readback drops glow that has no
  alpha, while on screen it adds up as usual. The parity metric only reads silhouette pixels,
  so this does not count.
- The gap was in her long hair, about 9 % brighter in WebGPU and up to 27 % in its shadowed
  lower strands. Debug renders of the hair's shadow, N·L, highlight and albedo terms matched
  pixel for pixel; the lighting term did not. The GLSL Fresnel uses `grazing = 1 - N·V`
  unclamped, so on strands whose smoothed normal faces away from the camera (N·V < 0) the
  grazing term exceeds 1 and the always-on negative specular (−0.06 below the highlight
  threshold) darkens them noticeably. `shadeSurface` clamped N·V to [0, 1]. It now clamps only
  from above, like the reference. Every profile improved and none got worse.
- What remains for Augusta: edge pixels (45 % of the error on 18 % of the pixels: crest spikes,
  hair strand outlines) and the bracer seams.

### Other changes in this batch

- Metal ramp: `smoothstep(0.3, 1, cap.a)` measures closer to the reference than the GLSL's
  `smootherstep` (Iuno 4.11 → 2.67, Augusta 5.95 → 6.10 under the old racy captures). The ramp
  feeds a `step(0.99, …)` switch that is sensitive to the curve. Using `smootherstep` for the
  direct band in `materials.ts` was tried and made Augusta worse (6.10 → 6.50); not kept.
- The WebGL viewer reads the scalar rules from `src/config/materials.js` through
  `src/helpers/material-rules.js` (greenCut, metallicBrightness, normal alpha, subsurface and
  skin colour removal, Tacet UV set and lighting, star tiling). The matching hard-coded lines in
  `ApplyMats.js` are gone. Raw WebGL captures of all nine profiles are pixel-identical before and
  after this change and the butterfly refactor. Exceptions that need extra textures or passes
  (Denia FX and milky way, visibility masks, Shorekeeper's up-depth pass) stay in `ApplyMats.js`.
- Outline width baseline: WebGL scales outlines by the view depth relative to half the depth of
  the mesh origin seen from its initial camera (`outlineBaseDistance`). The workbench used half
  the distance of its framed studio camera (×1.19, Augusta ×1.31), so outlines were 16–24 %
  thinner. `Character.outlineBaseline` now uses the reference camera; the value equals WebGL's
  (Augusta 47.581, Denia 46.019). Mean Δ fell on every profile (Augusta 5.61 → 5.38).
- CI: `.github/workflows/checks.yml` regenerates and validates the WGSL bindings (Mesa's
  software Vulkan driver for Dawn in Node), then runs typecheck, unit tests, build, the browser
  test and the parity compare (Playwright's Chromium + SwiftShader, `COMPARE_MAX_DIFF=5`) on
  every push and uploads `test-results/`. Installed Chrome stable never delivered the PNG export
  download under SwiftShader, so CI uses the same Chromium as local runs.
- Frame pacing: the render loop skips a frame while the GPU is still busy with the previous one
  (`queue.onSubmittedWorkDone`). On GPUs slower than the display this drops frames instead of
  queueing them, which removes the growing input lag and the long snapshot/PNG export waits
  (on a CI runner at 1 FPS the export took over 30 s). Fast GPUs are unaffected.
- World matrices are updated once per frame (`scene.matrixWorldAutoUpdate = false`; the
  character updates its own root) instead of once per render call, i.e. five skeleton
  traversals per frame become one. Compare output is unchanged.
- The eyes overlay pass is skipped while its weight is 0 (eyes hidden or overlay off): one of
  five scene passes less in those frames.
- Tests: props in the catalog, prop GLB contents, prop textures on disk, the shared rule table
  (every rule has a WebGL translation or is marked workbench-only).

Verification for this batch: `npm run typecheck` pass, `npm test` 24/24, `npm run build` pass,
`npm run test:browser` pass (SwiftShader), `npm run compare` table above, WebGL captures
pixel-identical before/after the WebGL-side refactors. GitHub Actions run for `d319d49`: all
steps green, and its parity numbers are identical to the local table (same values on a
different machine).

## 2026-12-19 · Claude Code session: parity tooling, parity fixes, generic glTF

### Parity is now measured, not eyeballed

- `?capture` on both pages renders one deterministic frame: first animation frame, head in its
  rest pose, eyes open, fixed light angle and palette, effect time 10 s, and the same camera
  (the workbench drops its panel padding). `window.__capture({ angle, palette, glow })` returns a PNG.
- `npm run compare [-- Denia Iuno]` captures both renderers per profile and writes
  `test-results/compare/<profile>.png` (WebGL | WebGPU | ×4 difference) plus `report.json` and
  `report.md`: silhouette IoU, mean RGB difference, share of pixels off by more than 24/255, and
  mean luminance. Both images are composited over black first, because the WebGL canvas is opaque
  wherever its bloom spills onto the page, while the workbench keeps the glow in alpha.
- Light angle convention (both pages): 0° lights the model from the camera side; WebGL's orbit
  angle θ maps to `90° − angle`.

### Parity fixes found with the report (WebGPU side unless noted)

| Fix | Effect |
|---|---|
| Face SDF side uses only the screen-plane light (`right.xy · light.xy`), as in GLSL | A light near the camera no longer half-shadows the face |
| Mip-chain bloom ported from `UnrealBloomPass` (half-res high pass at 0.4, kernels 3–11, radius 0.95 weights, the additive copy's `SRC_ALPHA` scaling ⇒ strength² · Σw) | Denia mean Δ 24.7 → 4.7, luminance 126 → 150 vs 148 |
| Outlines are lit (`mix(1, lighting, 0.667)`) and use `outlineHairBurnStrength` (Denia 0.7) | Outline colour matches |
| See-through eyes fade when the camera is above the head (`headUp` term) | Matches WebGL |
| Rim width near-fade term (`near`), which halves the reach at normal distances | Rim width matches |
| Screen-space shadow tint uses the light before the shadow, and per-part grade (Shorekeeper bangs 0.8 / 1.4) | Face and hat shadow tint match |
| Hair-band noise offset read from `UseNoiseOffset` (the catalog read a key that does not exist) | Band edges break up as in WebGL |
| `smootherstep` instead of `smoothstep` in the metal ramp, FTM metal mask and subsurface band | Metal and SSS edges match |
| Tacet decals are unlit, on their own UV set (Augusta uses FBX layer 4 = glTF `texcoord_4`) | Was lit and graded |
| Denia `_FX` star layers: per-part tiling (Hair 5 or 6, Down 4), static star mask with the 0.75 sparkle mix; only parts the WebGL viewer enables | Augusta and Galbrena no longer pick up their unused `_FX` textures |
| Augusta Taiyangguan: brightness 3, flat normal; Galbrena Up/Down and Denia_2 Down: no subsurface; Iuno Tacet lit | Per WebGL rules |

Result at 600 px, light 22°, day palette, bloom on (before the last two fixes above, and with
the capture races fixed in batch 3 still present):

| Profile | IoU | Mean Δ | Δ>24 | Luminance WebGL → WebGPU |
|---|---|---|---|---|
| Iuno | 0.997 | 2.71 | 2.3% | 107.6 → 107.3 |
| Galbrena | 0.993 | 2.06 | 1.7% | 92.0 → 92.3 |
| Galbrena-2 | 0.995 | 1.73 | 1.7% | 134.1 → 134.4 |
| Denia | 0.993 | 2.80 | 3.0% | 129.2 → 130.2 |
| Denia_2 | 0.990 | 3.25 | 3.4% | 107.4 → 108.1 |
| Denia_3 | 0.995 | 1.57 | 1.9% | 136.5 → 137.0 |
| Denia_4 | 0.992 | 2.17 | 2.6% | 142.3 → 143.3 |
| Augusta | 0.991 | 6.32 | 5.7% | 112.4 → 114.7 |
| Shorekeeper | 0.958 | 3.64 | 2.4% | 132.2 → 130.6 |

Shorekeeper's lower IoU is the butterfly prop, which the workbench does not render yet.
Augusta's remaining difference sat in hair bands and metal plates, which the noise-offset and
`smootherstep` fixes target. Run `npm run compare` for current numbers.

### Character configuration decoupled from the catalog builder

- `src/config/materials.js` holds the per-character material exceptions as data
  (`{ model: { part | "*": overrides } }`). `scripts/catalog.mjs` now contains no model ids;
  a unit test enforces that. Unknown rule keys fail the build. Texture-only skins inherit their
  model's rules.
- MMD outline weights (vertex colour G substitutes) live next to the rules.
- The studio framing factor is a character setting (`studioFraming`, Augusta 1.31 for her crest).

### Shader modularization groundwork

- vgpu mangles declarations per source module, and three dedupes code includes by node
  identity, so a helper imported by two entry modules was declared twice in one material
  (WGSL "redeclaration" at pipeline creation). `npm run shaders` now links all entry modules
  into one deduplicated WGSL bundle with one include (`gpu/src/bindings.ts`). Library modules in
  subfolders (`common/math.wgsl`, `common/tone.wgsl`) can be shared freely. A unit test checks
  the bundle declares each function once and the bindings are current.
- The Vite WGSL loader plugin is no longer needed at runtime.
- vgpu's mangling prefix is a hash of each module's absolute path, so bindings generated in
  two checkouts differed (found by CI). The linker renames prefixes after the module path
  inside `gpu/shaders` (`_vgsl_common_math__…`); output is now identical on every machine.

### Generic glTF/GLB models (WebGPU only)

- Drag a `.glb` onto the viewport, use “导入 glTF / GLB 模型”, or open `/gpu/?model=<url>`.
  Meshopt-compressed files work; Draco and KTX2 do not (no decoders are bundled).
- `gpu/src/generic.ts` maps metallic-roughness materials onto the toon WGSL functions: base
  colour/map, normal map (tangent or derivative frame), occlusion, roughness → specular, metal,
  emissive, blend and mask alpha, double-sidedness. Screen-space rim, colour-burn outlines, the
  depth pre-pass and bloom work as for game models. Skinning, morphs and the first animation clip play.
- Models are scaled to 150 units tall, because the depth-based effects are tuned for the game
  models, which are in centimetres.
- `Character` is now an interface with named passes, so catalog and generic models share the renderer.
- `npm run sample` builds `assets/samples/toon-sample.glb` procedurally (no third-party assets):
  several PBR materials, emission, blending, a skinned two-bone arm and a clip. “示例” loads it.

### Engineering

- Browser tests and the comparison share `tests/launch.mjs`. With `BROWSER_PATH` set, headless
  Chromium gets SwiftShader flags under which WebGPU canvases present
  (`--use-angle=vulkan --enable-features=Vulkan,DefaultANGLEVulkan,VulkanFromANGLE
  --use-vulkan=swiftshader --disable-vulkan-surface`). The default GL compositor cannot share
  swap-chain images with Dawn, and the device is destroyed on the first present.
- New unit tests: catalog rules (`tests/catalog.test.mjs`) and the shader bundle (`tests/shaders.test.mjs`).
- New browser test: generic glTF via `?model=` and via the file input, then back to a profile.

### Verification in this session (Linux container, no GPU, SwiftShader WebGPU)

- `npm run typecheck`: pass. `npm test`: 21/21 pass. `npm run build`: pass.
- `npm run test:browser`: pass (nine profiles, debug views, PNG export, layout, generic glTF,
  unsupported-browser fallback, WebGL after an HTTP 204 tangent response).
- `npm run compare`: table above.
- Page screenshots of a WebGPU canvas are blank under SwiftShader. Exported PNGs and
  `__capture` read the frame back and are correct.

## 2026-12-19 · Earlier Codex session (reconstructed)

- Restored `src/main.js` (it was gitignored) and added the Vite dev/build flow. Output goes to
  `build/`; the original `dist/` bundle is kept for reference.
- Tangent `.bin` files are validated (HTTP 204, empty, truncated or non-finite data fall back to
  MikkTSpace). This fixed black eyes and clothing. Zero normals in the FBX files are repaired.
- WebGPU workbench under `gpu/`: Three.js r187 `WebGPURenderer`, `vgpu` 0.6.0 for WGSL → TSL,
  TypeScript, FBX → GLB conversion with Meshopt (107.8 MB → 44.2 MB for eight models),
  character/outfit switching, lighting controls, debug views, PNG export, WebGL fallback.

## How to run

```sh
npm ci
npm run dev            # WebGL viewer at the Vite URL (click the splash), workbench at /gpu/
npm run typecheck
npm test
npm run build && npm run preview
npm run test:browser   # BROWSER_PATH=/path/to/chromium on machines without Chrome or a GPU
npm run compare
```

## TODOs

Highest value first.

- [ ] Layer toggles (`toggleableLayers`, `customToggleLayers`) in the workbench, including the
      butterfly's hide/offset stages for Shorekeeper.
- [ ] Augusta (Δ 3.7; bloom matches, see batch 3): edge pixels on the crest spikes and hair
      strand outlines, and the bracer seams (WebGL shows bright gaps there).
- [ ] Performance: measure on a discrete GPU and on mobile (SwiftShader numbers are not meaningful).
      Ideas: merge the bangs and hat depth passes into one RG target with MIN blending; render
      the depth-only passes at reduced resolution. (Skipping the hidden eyes pass is done.)
- [ ] Shader modularization, step 2: the WGSL modules are already one feature each and short
      (≤ 80 lines), so splitting them further is not worth it. The next step is the TSL graph in
      `gpu/src/materials.ts`: one builder per material kind (face, hair, body, fx) instead of one
      function with branches.
- [ ] Generic models: optional per-material hints (face / hair / skin by material name or glTF
      extras) to enable SDF faces and hair bands when a model provides the textures; Draco and
      KTX2 decoders; a framing heuristic for non-humanoid models.
- [ ] Move the remaining WebGL-only exceptions (Denia FX / milky way defines, visibility masks)
      into the rule table once the workbench implements visibility masks.
- [ ] Denia's chest "black hole" effect is a TODO in both renderers (`shaders/blackHole.glsl`).
- [ ] Confirm redistribution terms for the original shader code and the game-derived assets
      before any public reuse beyond this fork.
- [ ] Keep the WebGL page as the visual reference; tighten `COMPARE_MAX_DIFF` in CI (5 today,
      worst profile 3.7) as Augusta improves.

## Out of scope for now

- No GitHub Pages or Vercel deploy for the fork.
- `build/`, `.generated/`, `test-results/` and `node_modules/` stay untracked.
