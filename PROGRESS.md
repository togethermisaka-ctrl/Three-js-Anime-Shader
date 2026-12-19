# Progress and TODOs

The WebGL viewer (`/`) is the visual reference. The WebGPU workbench (`/gpu/`) is the path that
should match it and then go further. This file records what is done, how it was checked, and
what is left. Newest work first.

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

Result at 600 px, light 22°, day palette, bloom on (before the last two fixes above):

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

- [ ] Shorekeeper's butterfly prop in the workbench: compile the prop FBX and its clip to GLB,
      attach its root to `Bone_Piao082_R`, port `shaders/props/Shorekeeper/*.glsl` to WGSL.
- [ ] Clothing toggles (`toggleableLayers`, `customToggleLayers`) in the workbench.
- [ ] Augusta: re-check the hair band and metal difference after the latest fixes; tune if still above Δ 4.
- [ ] Performance: measure on a discrete GPU and on mobile (SwiftShader numbers are not meaningful).
      Ideas: merge the bangs and hat depth passes into one RG target with MIN blending; skip
      the eyes pass when the overlay is off or invisible; render passes at reduced resolution.
- [ ] Shader modularization, step 2: split `face`, `hair`, `depth` into feature modules
      (face SDF, eye parallax, hair bands, rim, screen-space shadows) under `gpu/shaders/features/`,
      now that shared library modules link correctly.
- [ ] Generic models: optional per-material hints (face / hair / skin by material name or glTF
      extras) to enable SDF faces and hair bands when a model provides the textures; Draco and
      KTX2 decoders; a framing heuristic for non-humanoid models.
- [ ] Decide whether the WebGL page should read `src/config/materials.js` too, so both renderers
      share one rule table (today `ApplyMats.js` still hard-codes the same exceptions).
- [ ] Denia's chest "black hole" effect is a TODO in both renderers (`shaders/blackHole.glsl`).
- [ ] Confirm redistribution terms for the original shader code and the game-derived assets
      before any public reuse beyond this fork.
- [ ] Keep the WebGL page as the visual reference until the workbench passes `npm run compare`
      with a threshold (`COMPARE_MAX_DIFF`) in CI.

## Out of scope for now

- No GitHub Pages or Vercel deploy for the fork.
- `build/`, `.generated/`, `test-results/` and `node_modules/` stay untracked.
