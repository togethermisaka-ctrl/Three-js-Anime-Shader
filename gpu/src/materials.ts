import { DoubleSide, type Node } from "three/webgpu";
import { attribute, dot, float, Fn, mix, sampler, tangentView, texture, uv, vec3, vec4 } from "three/tsl";
import { body, eyes, heart, lighting, outline } from "./bindings";
import type { MaterialSpec, Profile } from "./catalog";
import type { Textures } from "./textures";
import type { Targets } from "./targets";
import type { Uniforms } from "./uniforms";
import { black, depthMaterial, material, normal, outlinePass, shade, view, viewDepth, white } from "./materials/common";
import { hairSurface } from "./materials/hair";
import { bodySurface, eyeOverlay, faceSurface, starEffects, type PartInputs, type SurfaceTerms } from "./materials/parts";

const bitangent = normal.cross(tangentView).normalize().mul(attribute("tangent", "vec4").w);
type Builder = (ctx: PartInputs, base: SurfaceTerms) => SurfaceTerms;
const builders: Partial<Record<MaterialSpec["kind"], Builder>> = {
    hair: hairSurface, face: faceSurface, body: bodySurface,
};

function texcoord(set = 0): Node<"vec2"> {
    if (set === 0) return uv();
    return set <= 3 ? uv(set) : attribute(`texcoord_${set}`, "vec2");
}

// Material branches run once while building the graph. Only the selected maps are bound.
function surface(spec: MaterialSpec, profile: Profile, maps: Textures, targets: Targets, u: Uniforms) {
    const mat = material(spec.label);
    const { kind } = spec;
    const mask = spec.visibility && texture(maps.get(spec.visibility), uv()).g;
    if (spec.heartMap) {
        const heights = texture(maps.get(spec.heartMap));
        const viewTS = vec3(dot(view, tangentView), dot(view, bitangent), dot(view, normal));
        const coords = heart.heartCoords({ st: uv(), viewTS, heights, filtering: sampler(heights) });
        const base = texture(maps.get(spec.base, "color"), coords);
        const color = heart.heartColor({ rgb: base.rgb, st: uv(), layoutUV: uv(2), viewTS });
        mat.transparent = true;
        mat.fragmentNode = vec4(lighting.inspectMode({
            color, albedo: base.rgb, n: normal, depth: viewDepth, distance: u.distance, mode: u.mode,
        }), base.a);
        return { mat, overlay: undefined };
    }
    const st = spec.parallax ? eyes.eyeCoords({
        st: uv(), v: view, t: tangentView, b: bitangent,
        mask: texture(maps.get(spec.parallax), uv()).g, amount: spec.eyeDepth ?? 0,
    }) : kind === "fur" ? uv(2) : kind === "tacet" ? texcoord(spec.uvSet) : uv();
    const base = texture(maps.get(spec.base, "color"), st);
    if (kind === "tacet") {
        // Unlit decal, as in the WebGL reference.
        mat.transparent = true;
        mat.fragmentNode = vec4(lighting.inspectMode({
            color: base.rgb, albedo: base.rgb, n: normal, depth: viewDepth, distance: u.distance, mode: u.mode,
        }), base.a);
        return { mat, overlay: undefined };
    }
    const highlight = spec.highlight ? texture(maps.get(spec.highlight), uv()).a : float(0);
    const packed = spec.normal ? texture(maps.get(spec.normal), uv()) : vec4(0.5, 0.5, 0, 0);
    const n = spec.normal && !spec.flatNormal ? body.mappedNormal({
        n: normal, t: tangentView, b: bitangent, packed: packed.rg,
    }) : normal;
    const nl = dot(n, u.light).max(0);
    const nv = dot(n, view).clamp(0, 1);
    const ao = spec.useAlphaMask ? base.a : float(1);
    const diffuse = lighting.diffuseBand({ nl, occlusion: ao });
    // The headwear shadow uses a fixed tangent-space tilt for the fringe only.
    const hairLight = spec.tiltedHair ? dot(normal.sub(tangentView).add(bitangent).normalize(), u.light) : nl;
    const ctx = { spec, profile, maps, targets, u, n, nl: hairLight, nv, ao, packed };
    const terms: SurfaceTerms = { albedo: base.rgb, direct: diffuse, metal: float(0), cap: vec4(1) };
    const lit = builders[kind]?.(ctx, terms) ?? terms;
    let alpha: Node<"float"> = float(1);
    if (kind === "body" && !spec.useAlphaMask) {
        mat.transparent = true;
        alpha = base.a;
    } else if (kind === "fur") {
        mat.transparent = true;
        mat.depthWrite = false;
        mat.side = DoubleSide;
        alpha = base.r.mul(dot(n, view).abs().oneMinus().max(0).pow(3.25));
    }
    let rgb = shade({ ...lit, n, invRough: packed.a.oneMinus(), brightness: spec.metallicBrightness ?? 1 }, targets, u);
    if (lit.shadow) {
        const [brightness, saturation] = spec.shadowGrade ?? [0.75, 1.5];
        rgb = lighting.gradeShadow({ rgb, brightness, saturation, ...lit.shadow });
    }
    if (spec.emission) {
        rgb = rgb.mul(mix(white, vec3(...spec.emission).mul(1.1), base.a.greaterThanEqual(0.8).select(0.97, 0)));
    }
    rgb = lighting.grade({ rgb: rgb.add(highlight), exposure: u.exposure, saturation: u.saturation });
    if (spec.sparkle) rgb = starEffects(ctx, base.rgb, rgb);
    const final = lighting.inspectMode({
        color: rgb, albedo: base.rgb, n, depth: viewDepth, distance: u.distance, mode: u.mode,
    });
    mat.fragmentNode = Fn(() => {
        if (mask) mask.lessThan(0.999).discard();
        if (spec.greenCut) base.rgb.distance(vec3(0, 1, 0)).lessThan(spec.greenCut).discard();
        if (kind === "fx") base.a.lessThan(0.8).discard();
        return vec4(final, alpha);
    })();
    return { mat, overlay: eyeOverlay(ctx, st, base.rgb.add(highlight)) };
}

function ink(spec: MaterialSpec, maps: Textures, u: Uniforms, hasColor: boolean) {
    const line = spec.outline!;
    const weight = line.weight ?? (hasColor ? attribute("color", "vec3").g : 0.25);
    const { mat, light } = outlinePass(spec.label, u, weight, line.width, line.min);
    mat.transparent = true;
    const base = texture(maps.get(spec.base, "color"), uv()).rgb;
    const tint = line.color ? vec3(...line.color) : black;
    const rgb = outline.outlineColor({ base, ink: line.tint ? tint.mul(base) : tint,
        burn: line.burn, blend: line.color ? line.blend : 0, light });
    const mask = line.mask && texture(maps.get(line.mask), uv()).r;
    const cutout = spec.visibility && texture(maps.get(spec.visibility), uv()).g;
    mat.fragmentNode = Fn(() => {
        if (mask) mask.lessThan(0.001).discard();
        if (cutout) cutout.lessThan(0.999).discard();
        if (spec.greenCut) base.distance(vec3(0, 1, 0)).lessThan(spec.greenCut).discard();
        return vec4(rgb, 1);
    })();
    return mat;
}

export function makeMaterials(profile: Profile, maps: Textures, targets: Targets, u: Uniforms, hasColor: boolean) {
    const hidden = material("Hidden");
    hidden.visible = false;
    const opaque = depthMaterial();
    const slots = profile.materials.map(spec => {
        if (spec.hidden) return { mat: hidden, depth: hidden, overlay: hidden, outline: hidden };
        const { mat, overlay } = surface(spec, profile, maps, targets, u);
        return {
            mat, overlay: overlay ?? hidden,
            outline: spec.outline ? ink(spec, maps, u, hasColor) : hidden,
            depth: spec.visibility ? depthMaterial(texture(maps.get(spec.visibility), uv()).g) : opaque,
        };
    });
    return {
        color: slots.map(s => s.mat),
        depth: slots.map(s => s.depth),
        outline: slots.map(s => s.outline),
        eyes: slots.map(s => s.overlay),
        bangs: slots.map((s, i) => profile.materials[i].part.includes("Bangs") ? s.depth : hidden),
        hat: slots.map((s, i) => profile.materials[i].part === "Up" ? s.depth : hidden),
        dispose() {
            const materials = new Set(slots.flatMap(s => Object.values(s)));
            for (const mat of materials) mat.dispose();
        },
    };
}
