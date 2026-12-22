# WebGPU shader workflow

Start the Vite server from the repository root with `npm run dev` and open `/gpu/`.
Keep the WebGL viewer at `/` available for comparison.

## Where to edit

| Change | File |
| --- | --- |
| Face SDF direction and threshold | `gpu/shaders/face.wgsl` |
| Iris parallax and eyebrow overlay | `gpu/shaders/eyes.wgsl` |
| Hair bands and noise | `gpu/shaders/hair.wgsl` and `gpu/src/materials/hair.ts` |
| Skin, metal and fabric | `gpu/shaders/body.wgsl` and `gpu/src/materials/parts.ts` |
| Heart parallax and glass | `gpu/shaders/heart.wgsl` and `gpu/src/materials.ts` |
| Star layers | `gpu/shaders/special.wgsl` and `gpu/src/materials/parts.ts` |
| Depth, rim, outlines and surface lighting | `gpu/shaders/{depth,outline,lighting}.wgsl` and `gpu/src/materials/common.ts` |
| Bloom and effect props | `gpu/shaders/bloom.wgsl`, `gpu/src/post.ts`, `gpu/shaders/fx.wgsl` and `gpu/src/props.ts` |
| Material exceptions shared with WebGL | `src/config/materials.js` |

WGSL implements the math. TSL chooses textures, uniforms and render targets for
the active material. The catalog view and the glTF importer both call `shade` and
`outlinePass`. The per-part builders in `gpu/src/materials/` return lighting inputs
for the catalog view. `gpu/src/materials.ts` assigns those materials to passes.

## Adding a function

A top-level `gpu/shaders/*.wgsl` file is an entry. Its filename must be a valid
TypeScript identifier. Only its own `export fn` declarations appear in the
generated API. Put reusable helpers in subdirectories such as `common/` and
import them from WGSL. For example, `lighting.wgsl` contains this function.

```wgsl
import { smootherstep } from "./common/math.wgsl";

export fn diffuseBand(nl: f32, occlusion: f32) -> f32 {
    return smootherstep(0.0, 0.4, nl) * smoothstep(0.0, 0.2, occlusion);
}
```

Call it through `lighting.diffuseBand({ nl, occlusion: ao })` in a TSL graph.
The typed bridge currently handles `f32`, `vec2f`, `vec3f`, `vec4f`, `sampler` and
`texture_2d<f32>` inputs and scalar or vector results. Extend the type mapping and
its tests before exposing new types. The linker supports named declarations and
ordinary function signatures. Entry points and module-wide shader directives
are outside this material bridge.

## How linking works

1. `@vgpu/wgsl` resolves imports, minifies whitespace and reports export metadata.
2. `scripts/shader-linker.mjs` normalizes path-dependent prefixes, checks name
   collisions and deduplicates identical declarations. Each connected group of
   functions and their dependencies gets a single `vgpu/three` include.
3. Three.js attaches the include when a graph uses one of its exports. Functions
   that share helpers can travel together, even if only one is called. Independent
   passes such as bloom and outline extrusion stay separate.
4. Vite regenerates `gpu/src/bindings.ts` on startup and when a shader changes,
   including nested imports. Commit this generated file with the WGSL changes.
   Without the dev server, run `npm run shaders` after edits.

## Verification

```sh
npm run check:shaders
npm run typecheck
npm test
npm run build
npm run test:browser
npm run compare -- Denia Augusta
```

`check:shaders` requires a WebGPU adapter. It validates each entry and compiles
each final include after linking. The build checks the generated file for drift
without requiring a device. The browser suite checks the final shaders submitted
by Three.js for duplicate declarations and pass isolation.

Run `npm run compare` without profile names for all profiles. CI sets
`COMPARE_SIZE=600` and `COMPARE_MAX_DIFF=7`. The minimum silhouette IoU defaults
to 0.95 when `CI=true`. Set `COMPARE_MIN_IOU=0.95` locally to match it. Each PNG in
`test-results/compare/` shows WebGL, WebGPU and a magnified difference. The
colour metric applies to the shared foreground. The silhouette score separately
accounts for missing or extra regions. A blank pair fails the comparison.
