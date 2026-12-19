import { dot, mix, screenUV, smoothstep, texture, uv, vec2, vec3, vec4 } from "three/tsl";
import { depth, hair } from "../bindings";
import type { Bands, RGB } from "../catalog";
import type { Textures } from "../textures";
import type { Uniforms } from "../uniforms";
import { black, normal, view, viewDepth, type RGBNode, type Scalar } from "./common";
import type { PartInputs, SurfaceTerms } from "./parts";

function hairHighlights(maps: Textures, bands: Bands, base: RGBNode, hm: RGBNode, direct: Scalar, u: Uniforms) {
    const coords = texture(maps.get(bands.map), uv());
    const noise = texture(maps.get(bands.noise));
    const layer = ([tiling, offset, intensity]: RGB) =>
        noise.sample(vec2(coords.x.mul(tiling).add(offset), 0.5)).r.mul(2).sub(1).mul(intensity);
    const st = hair.bandCoords({
        y: coords.y, pitch: u.pitch, n: normal, v: view, noise: vec2(layer(bands.layers[0]), layer(bands.layers[1])),
        flow: vec3(...bands.flow), edge: vec3(...bands.edge), center: vec3(...bands.position),
        area: vec3(...bands.area), scale: vec3(...bands.scale), width: vec3(...bands.width),
        down: vec3(...bands.down), up: vec3(...bands.up), mute: vec3(...bands.mute),
        offset: vec3(...bands.noiseOffset), useNoise: vec3(...bands.useNoise),
    });
    const ramp = texture(maps.get(bands.ramp, "ramp"));
    return hair.hairBands({
        c: base, hm, direct, edge: ramp.sample(vec2(dot(normal, view), 0.875)).rg,
        mask: vec3(...bands.mask), hidden: vec3(...bands.hidden), dark: vec3(...bands.dark),
        bright: vec3(...bands.bright), additive: bands.add,
        a: ramp.sample(vec2(st.x, 0.125)).rgb, b: ramp.sample(vec2(st.y, 0.375)).rgb,
        d: ramp.sample(vec2(st.z, 0.625)).rgb,
    });
}

export function hairSurface(ctx: PartInputs, base: SurfaceTerms): SurfaceTerms {
    const { spec, profile, maps, targets, u, nl, nv, ao } = ctx;
    let { albedo, direct } = base;
    let shadow: SurfaceTerms["shadow"];
    const hm = spec.hairMask ? texture(maps.get(spec.hairMask), uv()).rgb : black;
    if (spec.shadow && spec.offset) {
        direct = hair.bangsLight({ nl, mask: hm.g, ao, shadow: vec4(...spec.shadow), offset: vec3(...spec.offset) });
    } else {
        direct = smoothstep(0, 0.12, nl).mul(smoothstep(0, 0.26, ao));
    }
    if (spec.part === "Bangs") {
        const eyes = texture(targets.eyes.texture, screenUV);
        albedo = albedo.mul(eyes.a.mul(u.eyes).oneMinus()).add(eyes.rgb.mul(u.eyes));
        if (profile.headwear) {
            const visibility = mix(1, depth.headwearVisibility({
                depthMap: texture(targets.hat.texture), st: screenUV,
                depth: viewDepth, distance: profile.headwear,
            }), u.shadows);
            shadow = { visibility, unshadowed: direct };
            direct = direct.mul(visibility);
        }
    }
    albedo = spec.bands ? hairHighlights(maps, spec.bands, albedo, hm, direct, u) :
        mix(albedo, albedo.mul(2).add(0.05), hm.r.add(direct).sub(1).max(0).mul(smoothstep(0.5, 1, nv)).mul(0.5));
    return { ...base, albedo, direct, shadow };
}
