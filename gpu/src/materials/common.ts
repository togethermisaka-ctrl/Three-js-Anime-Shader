import { BackSide, DoubleSide, MeshBasicNodeMaterial, type Node } from "three/webgpu";
import {
    cameraProjectionMatrix, dot, Fn, modelNormalMatrix, modelViewMatrix, normalLocal,
    normalViewGeometry, positionLocal, positionView, positionViewDirection, screenUV, texture, vec3, vec4,
} from "three/tsl";
import { depth, lighting, outline } from "../bindings";
import type { Targets } from "../targets";
import type { Uniforms } from "../uniforms";

export type Scalar = Node<"float">;
export type RGBNode = Node<"vec3">;
export const viewDepth = positionView.z.negate();
export const view = positionViewDirection;
export const normal = normalViewGeometry;
export const white = vec3(1);
export const black = vec3(0);

export function material(name: string) {
    const mat = new MeshBasicNodeMaterial();
    mat.name = name;
    return mat;
}

export function depthMaterial(mask?: Scalar) {
    const mat = material("View distance");
    mat.side = DoubleSide;
    mat.fragmentNode = Fn(() => {
        if (mask) mask.lessThan(0.999).discard();
        return vec4(viewDepth, 0, 0, 1);
    })();
    return mat;
}

interface Surface {
    albedo: RGBNode;
    n: RGBNode;
    direct: Scalar;
    invRough: Scalar;
    metal: Scalar;
    cap: Node<"vec4">;
    brightness: number;
}

// Both glTF imports and catalog materials use the same screen-space lighting.
export function shade({ albedo, n, direct, invRough, metal, cap, brightness }: Surface, targets: Targets, u: Uniforms) {
    const rim = depth.rimLight({
        depthMap: texture(targets.depth.texture), st: screenUV, depth: viewDepth, n, l: u.light, v: view, width: u.rim,
    }).mul(u.rim.greaterThan(0).select(1, 0));
    return lighting.shadeSurface({
        rgb: albedo, n, v: view, l: u.light, direct, rim, lightTint: u.lightTint, shadowTint: u.shadowTint,
        ambientTint: u.ambientTint, rimTint: u.rimTint, strength: u.strength, invRough, metal, cap, brightness,
    });
}

export function outlinePass(label: string, u: Uniforms, weight: Scalar | number, width: number, minimum: number) {
    const mat = material("Outline " + label);
    mat.side = BackSide;
    const position = outline.outlinePosition({
        p: modelViewMatrix.mul(vec4(positionLocal, 1)).xyz, n: modelNormalMatrix.mul(normalLocal).normalize(),
        weight, width, minimum, scale: u.outline, baseline: u.outlineBaseline,
    });
    mat.vertexNode = cameraProjectionMatrix.mul(vec4(position, 1));
    // The reference shades outlines with the surface lighting (no rim, no texture detail).
    const n = normalViewGeometry;
    const light = lighting.shadeSurface({
        rgb: white, n, v: view, l: u.light, direct: lighting.diffuseBand({ nl: dot(n, u.light).max(0), occlusion: 1 }),
        rim: 0, lightTint: u.lightTint, shadowTint: u.shadowTint, ambientTint: u.ambientTint, rimTint: u.rimTint,
        strength: u.strength, invRough: 1, metal: 0, cap: vec4(1), brightness: 1,
    });
    return { mat, light };
}
