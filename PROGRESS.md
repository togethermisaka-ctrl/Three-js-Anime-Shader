# Progress and TODOs

This note records the local work from Codex thread `01a28c9d-2b5f-7d93-a1f7-94c652d8917f` on 2026-12-19. The original WebGL viewer remains available. A separate WebGPU workbench now lives under `/gpu/`.

The last Codex turn finished the browser checks, then stopped because the workspace ran out of credits. The summary below is reconstructed from that thread and the current working tree.

## Completed

### Repository assessment

- Cloned [Misakago/Three-js-Anime-Shader](https://github.com/Misakago/Three-js-Anime-Shader) at `26a5998`.
- The GLSL character shading is strong: face SDF shadows, layered hair highlights, screen-space rim light, bangs shadows, hat ray-marched shadows, outlines, eye parallax, and special materials.
- Engineering gaps at clone time: `src/main.js` was gitignored, the homepage loaded a compiled bundle, asset requests could 404, and character logic was tightly bound to game assets.

### WebGL viewer restored

- Restored `src/main.js` and added a Vite dev/build flow. Production output goes to `build/`. The original `dist/` bundle is kept for reference.
- Eyes and clothing went black because tangent `.bin` requests returned HTTP 204 and the loader treated the empty body as valid data.
- Tangents are now validated. Missing, empty, truncated, or non-finite data falls back to MikkTSpace.
- Invalid texture URLs and optional asset loading were fixed. Background music loads after the first click.
- Shared tangent/normal repair also covers 16 zero-normal vertices found in the original FBX files.

### WebGPU / vgpu workbench

- Kept Three.js r152 on the WebGL page. The `gpu/` workspace uses Three.js r187, `vgpu` 0.6.0, TypeScript, and WGSL modules.
- FBX files are converted to GLB at build/dev time, with Meshopt compression. Codex measured the eight models dropping from 107.8 MB to 44.2 MB.
- WGSL is split into lighting, face, hair, body, outline, depth, bloom, special effects, and tone mapping.
- `npm run shaders` generates TSL declarations through `vgpu/three`.
- The workbench supports character/outfit switching, lighting controls, debug views, PNG export, and a WebGL fallback link.
- `npm test` covers tangent fallback, model decode, bones, material groups, and related engineering checks. Codex reported 14 passing tests.
- `npm run test:browser` passed on this machine with an NVIDIA Turing WebGPU adapter. It rendered the nine character/outfit profiles, checked PNG export, and confirmed WebGL still works after a simulated HTTP 204 tangent response.

## How to run

```sh
npm ci
npm run dev
```

- WebGL viewer: the Vite URL, then click the splash image.
- WebGPU workbench: `/gpu/` or `npm run dev:gpu`.

```sh
npm run typecheck
npm test
npm run build
npm run preview
npm run test:browser
```

## TODOs

- [ ] Document the WebGPU workbench in `README.md` (entry URL, browser requirements, scripts).
- [ ] Re-run `npm test`, `npm run build`, and `npm run test:browser` after this push, on a clean clone.
- [ ] Compare WebGL and WebGPU frames side by side for all nine profiles, including bangs, hats, outlines, and special effects.
- [ ] Measure discrete-GPU and mobile performance. Earlier WebGL checks used software rendering for the first diagnosis.
- [ ] Finish shader modularization. Current WGSL files are still coarse (`face`, `hair`, `body`) rather than feature-level modules such as face SDF, hair highlights, and eye parallax.
- [ ] Decide whether the long-term path is the current standalone WebGPU renderer, or Three.js `WebGPURenderer` + TSL as the main material path.
- [ ] Separate character-specific material rules from the shading algorithms.
- [ ] Add a generic glTF/GLB material adapter so non-game models can use the renderer.
- [ ] Confirm redistribution terms for the original shader code and the game-derived assets before any public reuse beyond this fork.
- [ ] Keep the WebGL page as the visual reference until the WebGPU path matches it.

## Out of scope for this snapshot

- No GitHub Pages or Vercel deploy was set up for the fork.
- `build/`, `.generated/`, `test-results/`, and `node_modules/` stay untracked.
