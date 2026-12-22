import type { Node } from "three/webgpu";
import { dot, float, mix, screenUV, texture, uv, vec2, vec3 } from "three/tsl";
import { body, depth, eyes, face, special } from "../bindings";
import type { MaterialSpec, Profile } from "../catalog";
import type { Textures } from "../textures";
import type { Targets } from "../targets";
import type { Uniforms } from "../uniforms";
import { black, material, view, viewDepth, type RGBNode, type Scalar } from "./common";

export interface PartInputs {
    spec: MaterialSpec;
    profile: Profile;
    maps: Textures;
    targets: Targets;
    u: Uniforms;
    n: RGBNode;
    nl: Scalar;
    nv: Scalar;
    ao: Scalar;
    packed: Node<"vec4">;
}

export interface SurfaceTerms {
    albedo: RGBNode;
    direct: Scalar;
    metal: Scalar;
    cap: Node<"vec4">;
    shadow?: { visibility: Scalar; unshadowed: Scalar };
}

export function faceSurface({ spec, maps, u, targets, n }: PartInputs, base: SurfaceTerms): SurfaceTerms {
    if (!spec.sdf || !spec.faceMask || !spec.earMask) return base;
    const side = dot(u.headRight, u.light);
    const coords = face.faceCoords({ st: uv(), side });
    const sdf = texture(maps.get(spec.sdf), coords).ra;
    const lit = face.faceShade({ sdf, side, forward: dot(u.headForward, u.light), width: spec.width ?? 0.025 });
    const visibility = mix(1, depth.bangsVisibility({
        depthMap: texture(targets.bangs.texture), st: screenUV, depth: viewDepth,
        n, l: u.light, mask: texture(maps.get(spec.faceMask), uv()).r,
    }), u.shadows);
    const unshadowed = mix(lit, base.direct, texture(maps.get(spec.earMask), uv()).r);
    return { ...base, direct: unshadowed.mul(visibility), shadow: { visibility, unshadowed } };
}

export function bodySurface({ spec, maps, u, n, nl, ao, packed }: PartInputs, base: SurfaceTerms): SurfaceTerms {
    let { metal, cap, albedo } = base;
    const ftm = spec.ftm ? texture(maps.get(spec.ftm), uv()).g : float(0);
    if (spec.normal && spec.matcap) {
        metal = body.metalMask({ pack: packed, mask: ftm, useAlpha: Number(spec.useNormalAlpha) });
        cap = texture(maps.get(spec.matcap, "color"), body.matcapCoords({ n, v: view, l: u.light }));
    }
    if (spec.subsurface || spec.skin) {
        const skin = spec.ftm ? ftm.lessThanEqual(0).select(1, 0) :
            spec.idMap ? texture(maps.get(spec.idMap), uv()).r : float(0);
        albedo = body.scatter({
            rgb: albedo, nl, diffuse: base.direct, skin, metal, midTint: u.midTint,
            fabricTint: spec.subsurface ? vec3(...spec.subsurface) : black,
            skinTint: spec.skin ? vec3(...spec.skin) : black,
        });
    }
    const direct = spec.solidShadow
        ? base.direct.mul(body.solidShadow({ alpha: ao, ramp: vec3(...spec.solidShadow) }))
        : base.direct;
    return { ...base, direct, metal, cap, albedo };
}

export function eyeOverlay({ spec, maps }: PartInputs, st: Node<"vec2">, rgb: RGBNode) {
    if (!spec.faceMask && !spec.eyeMask) return;
    const overlay = material("Overlay " + spec.label);
    overlay.fragmentNode = eyes.eyeOverlay({
        rgb,
        mask: spec.faceMask ? texture(maps.get(spec.faceMask), uv()).r : 0,
        brow: spec.eyebrows ? texture(maps.get(spec.eyebrows), uv()).r : 0,
        iris: spec.eyeMask ? texture(maps.get(spec.eyeMask), st).r : -1,
    });
    return overlay;
}

export function starEffects({ spec, maps, nv, u }: PartInputs, base: RGBNode, rgb: RGBNode) {
    const { kind } = spec;
    const scroll = vec2(u.time, u.time.negate()).mul(spec.speed ?? -0.04);
    if (spec.sparkle && spec.milk) {
        const noise = texture(maps.get(spec.milk, "pattern"), view.xy.mul(spec.starTiling ?? 4).add(scroll)).rgb;
        const spark = texture(maps.get(spec.sparkle, "mask"), view.xy.mul(8).add(scroll)).r;
        const amount = kind === "fx" ? float(1) : spec.milkMask ? texture(maps.get(spec.milkMask), uv()).g : float(0);
        const stars = special.starField({ rgb: base, noise, spark, mask: amount,
            facing: nv.oneMinus(), red: Number(spec.part === "Up") });
        rgb = amount.greaterThan(0.5).select(stars, rgb);
    }
    if (spec.sparkle && spec.fx) {
        const fx = texture(maps.get(spec.fx, "pattern"));
        const stars = uv().mul(spec.starTiling ?? 4);
        const opacity = fx.sample(uv()).a;
        if (kind === "hair") {
            // Fixed star mask; the sparkle drifts with the view and partly follows the stars.
            const drift = mix(view.xy.mul(viewDepth).div(6).add(scroll), stars.add(scroll), 0.75);
            rgb = special.hairSparkle({ rgb, red: fx.sample(stars).r, opacity,
                spark: texture(maps.get(spec.sparkle, "mask"), drift).r });
        } else {
            rgb = rgb.add(fx.sample(stars.add(scroll)).r.mul(opacity));
        }
    }
    return rgb;
}
