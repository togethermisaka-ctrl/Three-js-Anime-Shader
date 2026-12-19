import { HalfFloatType, LinearFilter, MeshBasicNodeMaterial, QuadMesh, RenderTarget, RGBAFormat, Vector2,
    type Node, type WebGPURenderer } from "three/webgpu";
import { sampler, screenUV, texture, uniform, vec4 } from "three/tsl";
import { bloom } from "./bindings";
import type { Targets } from "./targets";
import type { Uniforms } from "./uniforms";

// Same constants as the WebGL reference (UnrealBloomPass(size, strength, 0.95, 0.4)).
const THRESHOLD = 0.4;
const RADIUS = 0.95;
const KERNELS = [3, 5, 7, 9, 11];
const FACTORS = [1.0, 0.8, 0.6, 0.4, 0.2].map(f => f + (1.2 - 2 * f) * RADIUS);
const FACTOR_SUM = FACTORS.reduce((a, b) => a + b);

function quad(fragmentNode: Node) {
    const mat = new MeshBasicNodeMaterial();
    mat.fragmentNode = fragmentNode;
    mat.depthTest = false;
    mat.depthWrite = false;
    return new QuadMesh(mat);
}

function target(name: string) {
    const t = new RenderTarget(1, 1, {
        format: RGBAFormat, type: HalfFloatType, magFilter: LinearFilter, minFilter: LinearFilter,
        depthBuffer: false, generateMipmaps: false,
    });
    t.texture.name = name;
    return t;
}

export function postprocessing(t: Targets, u: Uniforms) {
    const bright = target("Bloom bright");
    const across = KERNELS.map((_, i) => target("Bloom horizontal " + i));
    const down = KERNELS.map((_, i) => target("Bloom vertical " + i));
    const steps = KERNELS.map(() => [uniform(new Vector2()), uniform(new Vector2())] as const);
    const strength = uniform(0);
    const sample = (rt: RenderTarget) => texture(rt.texture, screenUV);

    const color = sample(t.color);
    const extract = quad(bloom.highPass({ image: color, filtering: sampler(color), st: screenUV, threshold: THRESHOLD }));
    const blurs = KERNELS.flatMap((radius, i) => {
        const source = sample(i ? down[i - 1] : bright);
        const middle = sample(across[i]);
        return [
            quad(bloom.gaussianBlur({ image: source, filtering: sampler(source), st: screenUV, step: steps[i][0], radius })),
            quad(bloom.gaussianBlur({ image: middle, filtering: sampler(middle), st: screenUV, step: steps[i][1], radius })),
        ];
    });
    const mips = down.map(sample);
    const glow = bloom.mipSum({
        m0: mips[0], m1: mips[1], m2: mips[2], m3: mips[3], m4: mips[4], filtering: sampler(mips[0]), st: screenUV,
        weights: vec4(...FACTORS.slice(0, 4)), last: FACTORS[4],
    });
    const final = quad(bloom.composite({ pixel: color, glow, strength }));
    const copy = quad(color);
    const quads = [extract, ...blurs, final, copy];

    return {
        resize(width: number, height: number) {
            let w = Math.round(width / 2), h = Math.round(height / 2);
            bright.setSize(w, h);
            for (const [i, step] of steps.entries()) {
                across[i].setSize(w, h);
                down[i].setSize(w, h);
                step[0].value.set(1 / w, 0);
                step[1].value.set(0, 1 / h);
                w = Math.max(1, Math.round(w / 2));
                h = Math.max(1, Math.round(h / 2));
            }
        },
        render(renderer: WebGPURenderer) {
            const s = u.glow.value;
            if (s > 0) {
                renderer.setRenderTarget(bright);
                extract.render(renderer);
                for (let i = 0; i < KERNELS.length; i++) {
                    renderer.setRenderTarget(across[i]);
                    blurs[2 * i].render(renderer);
                    renderer.setRenderTarget(down[i]);
                    blurs[2 * i + 1].render(renderer);
                }
                // The reference adds its composite with SRC_ALPHA blending, and the composite's
                // alpha is strength × the factor sum, so the glow scales with strength squared.
                strength.value = s * s * FACTOR_SUM;
                renderer.setRenderTarget(null);
                final.render(renderer);
            } else {
                renderer.setRenderTarget(null);
                copy.render(renderer);
            }
        },
        dispose() {
            for (const q of quads) if (!Array.isArray(q.material)) q.material.dispose();
            for (const rt of [bright, ...across, ...down]) rt.dispose();
        },
    };
}
