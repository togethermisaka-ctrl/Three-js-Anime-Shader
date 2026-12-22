I wanted an anime-style shader that runs on the web but couldn't find one anywhere... So I wrote my own :P

Note: Assets are downloaded on the first visit. Once cached, pages load in just 1–2 seconds on PC.

<p align="center"><img width="882" height="496" alt="" src="https://github.com/user-attachments/assets/f130fcb9-19da-4e39-a179-4a10cef8371f" /></p>
<p align="center"><img width="882" height="496" alt="Anime-Style Shading of 3D Models (Three.js / GLSL)" src="https://github.com/user-attachments/assets/bbe37d8e-e136-4959-802f-5cad2b658180" /></p>
<p align="center"><img width="882" height="496" alt="" src="https://github.com/user-attachments/assets/1d1d01bc-e15c-4098-b6d7-9811f6119798" /></p>
<p align="center"><img width="882" height="496" alt="Anime-Style Shading of 3D Models (Three.js / GLSL)" src="https://github.com/user-attachments/assets/7c6d5aec-5619-4779-bb50-157c5dee6dfb" /></p>
<details>
<summary>Clothing Toggles</summary>
<p align="center"><img width="882" height="496" alt="Anime-Style Shading of 3D Models (Three.js / GLSL)" src="https://github.com/user-attachments/assets/4192e91b-58b4-4655-b41d-8771c3167bc2" /></p>
</details>
<details>
<summary>Shorekeeper's Blue "Flaming" Butterfly</summary>
<p align="center"><img width="882" height="496" alt="Shorekeeper's Butterfly (Three.js / GLSL Anime Shader" src="https://github.com/user-attachments/assets/8d5698de-22f2-431a-915c-6a80ad2f88d4" /></p>
</details>
<details>
<summary>Denia's Arms and Legs</summary>
<p align="center"><img width="882" height="498" alt="Denia's Legs (Three.js Anime Shader)" src="https://github.com/user-attachments/assets/b17b7b0a-abbd-4a22-87bd-8d53109a879a" /></p>
</details>

## Characters
These links are just shortcuts. You can freely switch between characters and outfits anytime.
- [Aemeath](https://zaneatega.github.io/Three-js-Anime-Shader?char=aemeath)
- [Augusta](https://zaneatega.github.io/Three-js-Anime-Shader?char=augusta)
- [Denia](https://zaneatega.github.io/Three-js-Anime-Shader?char=denia)
    - [Default Outfit](https://zaneatega.github.io/Three-js-Anime-Shader?char=denia)
    - [Breakdown Form](https://zaneatega.github.io/Three-js-Anime-Shader?char=denia_2)
    - [Solar5 Outfit](https://zaneatega.github.io/Three-js-Anime-Shader?char=denia_3)
    - [White Dress](https://zaneatega.github.io/Three-js-Anime-Shader?char=denia_4)
- [Galbrena](https://galbrena.vercel.app)
    - [Default Outfit](https://galbrena.vercel.app)
    - Angel
- [Iuno](https://zaneatega.github.io/Three-js-Anime-Shader?char=iuno)
- [Shorekeeper](https://zaneatega.github.io/Three-js-Anime-Shader?char=shorekeeper)

## Shader Features

- **Nov. 9, 2025** (Initial commit):
    - Inverted Hull Outlines (see **12/17/26** for the current implementation)
    - SDF-Based Anime Face Shadows (see **12/20/26** for the current implementation)
    - Blinn-Phong Specular
    - Fresnel
    - Rim Lighting
    - Time-of-Day Palettes: separate tints for light, rim, ambient, and shadow, with adjustable strength
    - GT Tonemapping
    - Post-processing Bloom using `UnrealBloomPass`
- **05/29/26:** Stylized metallic matcap lookup using combined view and light reflection vectors instead of view-space normals
- **11/11/26:**
    - **Shadows:** A smoothstep over half-Lambert, where the main texture's alpha enforces baked occlusion and multiplies in solid shadows, with `SolidShadowProcess` controlling how much alpha is needed to reach full shadow and `SolidShadowWidth` controlling the transition.
    - **Hair Shading:** A smoothstep over half-Lambert, where WuWa's `ShadowProcess` and `ShadowWidth` set position and transition width, with HM.g and shadow offset parameters shifting the shadow edge.
    - **Hair Highlights:** Three bands positioned by HN.g and shifted by camera pitch and grazing angle, with colors from a ramp.
        - Masking: HM.r or HM.b and rim, with strength blending from `HighlightColorIntensity` in light and `_Dark` in shadow
        - `ScaleArea` makes the bands wider and softer or narrower and sharper depending on viewing angle, never going below `Scale`.
        - To break up a band's uniform appearance, two noise layers sampled along HN.r distort its boundary, with separate offsets above and below its center.
        - Older character models simply use HM.r attenuated by shadow and modulated by `NdotV`
- **11/12/26:**
    - Eye depth using view-dependent, EM-masked UV displacement
    - Subsurface Scattering: A light-to-shadow transition band with separate colors for skin and non-skin regions
- **11/13/26:** Replace Fresnel-based rim lighting with screen-space rim lighting
- **11/29/26:** View-driven see-through bangs by rendering the face to a buffer and sampling in screen space; HET textures are used to control facial region visibility
- **12/05/26:** Allow materials to use transparency based on WuWa's `UseMainTexA` flag
- **12/16/26:** Bangs shadows using screen-space offset along light direction, then depth comparison
- **12/17/26:** Revamped Outlines
    - Extrudes along the normalized XY of the view-space normal instead of the full 3D normal
    - Width: `OutlineWidth`, `MinWidth`, vertex color G channel, distance scaling
    - Blends WuWa's `OutlineColor` and `OutlineColorTint` with my Color Burn approach
    - Note: This is my own take, not derived from however WuWa does it
- **12/19/26:** Hats and other headwear use screen-space ray marching to cast shadows
- **12/20/26:** Face shadows use an SDF texture, mirroring UVs and blending between the R and A channels based on the light direction relative to the head's right and forward axes
- **Special Effects:** Aemeath's Heart, Denia's Arms and Legs, Denia's Hair Sparkles, Fur, Shorekeeper's Blue "Flaming" Butterfly

## Usage

Use Node.js 22.12+ and a WebGL 2 browser. Run the following from the repository root.

```sh
npm ci
npm run dev
```

Open the local URL printed by Vite and click the splash image to enter the viewer. Add
`?char=Iuno` to the URL to start with a different character.

Run `npm run build` followed by `npm run preview` to check the production site.
Serve the entire `build/` directory over HTTP. The original bundle in `dist/` is
retained for reference. Neither mode loads it.

The entry point is `src/main.js`. Vite imports the main GLSL sources as text and
copies runtime resources with their original paths. Restart the development server
after adding or renaming texture files so Vite refreshes the optional asset list.

Each precomputed tangent file contains four float32 values per FBX vertex before
vertex merging. When a file is missing, empty, truncated or contains non-finite
values, the viewer computes tangents with MikkTSpace. To check this fallback,
block the Denia tangent request in browser developer tools and reload. The console
should report regeneration and both iris detail and clothing shading should remain visible.

### WebGPU workbench

The WebGPU workbench is served at `/gpu/` (`npm run dev:gpu` opens it). It needs a
browser with WebGPU enabled (Chrome/Edge 113+, Safari 26+, Firefox 141+ on Windows)
and a secure context (localhost or HTTPS). Without WebGPU it offers the WebGL page instead,
keeping the selected outfit.

- Same characters and outfits as the WebGL viewer (`?char=Iuno`, `?char=Galbrena-2`, ...).
- Light angle, palettes, exposure, saturation, outline width, rim light, bloom, shadow and
  see-through-bangs toggles, debug views (base colour, normals, depth) and transparent PNG export.
- **glTF 2.0 meshes** can be opened by dragging a self-contained `.gltf` or `.glb` onto the viewport,
  using “导入 glTF / GLB 模型”, or opening `/gpu/?model=<url>`. URL imports support HTTP(S) resources
  on the same origin or with CORS. Local files must embed their textures and buffers.
  Meshopt compression is supported. Draco and KTX2 decoders are not configured.
  Generic models use the toon body pipeline (banded diffuse, highlights,
  Fresnel, screen-space rim, colour-burn outlines, bloom) on their PBR textures. “示例” loads a
  procedural sample (`npm run sample` regenerates it).

Models are converted from FBX to Meshopt-compressed GLB at build/dev time (`npm run assets:gpu`).
Vite watches `gpu/shaders` and updates the typed TSL bindings in `gpu/src/bindings.ts`.
Use `npm run shaders` to regenerate them outside Vite. The [shader guide](docs/shaders.md)
explains how to add a function, share material code and check the compiled result.
Character-specific material exceptions live in `src/config/materials.js`.

### Checks

```sh
npm run typecheck      # TypeScript (gpu/)
npm run check:shaders  # validate WGSL entries and linked includes on a WebGPU adapter
npm test               # unit tests: tangents, models, catalog rules, shader bundle
npm run build          # production site in build/
npm run test:browser   # end-to-end in Chrome (WebGPU, fallback, WebGL)
npm run compare        # WebGL vs WebGPU parity report in test-results/compare/
```

On a machine without a GPU, set `BROWSER_PATH` to a Chromium binary (or `HEADLESS_GPU=swiftshader`
with an installed Chrome). The tests then add the SwiftShader flags from `tests/launch.mjs`, which
let headless Chromium present WebGPU canvases. `.github/workflows/checks.yml` runs all of the above
on every push (with Playwright's Chromium). Each comparison requires overlapping foreground
pixels. CI also checks that each profile has a mean colour difference of at most 7/255 over
the intersection and a silhouette intersection-over-union of at least 0.95.

Shared configuration lives in `src/config/`: characters (`chars.js`), per-part material
exceptions read by both renderers (`materials.js`), props (`props.js`) and the butterfly's
material parameters (`butterfly.js`).

Current progress and remaining work are listed in [PROGRESS.md](PROGRESS.md).

## License
Just show me what you're making with it! (credits appreciated)

## References
- [Mayacoda](https://www.maya-ndljk.com/blog/threejs-basic-toon-shader) - Vertex & Fragment Shaders Foundation
- [LoBeyJon - Anime Face Shadow in Unity URP](https://www.youtube.com/watch?v=LKR1ITdOeKM)
- [encore.moe](https://encore.moe/)
    - Hair Shading
    - Depth-Based Edge Detection
    - Helped me figure out how some textures are meant to be used
- [Phoebe Face Lab](https://phoebe-face-lab.vercel.app/) - See-Through Bangs
- [Jonn](https://wheresjonn.gumroad.com/) - Went over his shader in Blender to get a general idea of how Denia's arms and legs worked
- [丁不是三分仪](https://www.aplaybox.com/details/model/rkhv9hm79ei0) - I used their Aemeath Blender project as a reference for the heart's Parallax Occlusion Mapping
- Claude - Shorekeeper's Butterfly: I gave it the game's textures and JSON material configurations, and it used those to figure out how the effect worked and put together a standalone demo. Impressive. Very nice. I was left with the comparatively boring job of creating the system for adding and managing character props.
- Game Assets: HoyoToon, sentination1999, encore.moe, & startorch.academy - Saved me quite a bit of time compared to digging through game files in FModel
