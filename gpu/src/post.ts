import { MeshBasicNodeMaterial, QuadMesh, type Node, type WebGPURenderer } from "three/webgpu";
import { texture, screenUV, vec2, sampler } from "three/tsl";
import { bloom } from "./bindings";
import type { Targets } from "./targets";
import type { Uniforms } from "./uniforms";

function quad(fragmentNode: Node) {
    const mat = new MeshBasicNodeMaterial();
    mat.fragmentNode = fragmentNode;
    mat.depthTest = false;
    mat.depthWrite = false;
    return new QuadMesh(mat);
}

export function postprocessing(t: Targets, u: Uniforms) {
    const color = texture(t.color.texture, screenUV);
    const x = texture(t.bloomX.texture, screenUV);
    const y = texture(t.bloomY.texture, screenUV);
    const horizontal = quad(bloom.bloomBlur({
        image: color, filtering: sampler(color), st: screenUV, axis: vec2(3, 0), extract: 1,
    }));
    const vertical = quad(bloom.bloomBlur({
        image: x, filtering: sampler(x), st: screenUV, axis: vec2(0, 1), extract: 0,
    }));
    const final = quad(bloom.composite({ pixel: color, glow: y, strength: u.glow }));
    const copy = quad(color);
    return {
        render(renderer: WebGPURenderer) {
            if (u.glow.value > 0) {
                renderer.setRenderTarget(t.bloomX);
                horizontal.render(renderer);
                renderer.setRenderTarget(t.bloomY);
                vertical.render(renderer);
                renderer.setRenderTarget(null);
                final.render(renderer);
            } else {
                renderer.setRenderTarget(null);
                copy.render(renderer);
            }
        },
        dispose() {
            for (const q of [horizontal, vertical, final, copy]) {
                if (!Array.isArray(q.material)) q.material.dispose();
            }
        },
    };
}
