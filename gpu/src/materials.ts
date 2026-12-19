import { BackSide, DoubleSide, MeshBasicNodeMaterial, type Node } from "three/webgpu";
import {
    attribute, cameraProjectionMatrix, dot, float, Fn, mix, modelNormalMatrix,
    modelViewMatrix, normalLocal, normalViewGeometry, positionLocal, positionView,
    positionViewDirection, screenUV, smoothstep, tangentView, texture, uv, vec2, vec3, vec4,
} from "three/tsl";
import { body, depth, face, hair, lighting, outline, special } from "./bindings";
import type { Bands, MaterialSpec, Profile, RGB } from "./catalog";
import type { Textures } from "./textures";
import type { Targets } from "./targets";
import type { Uniforms } from "./uniforms";

type Scalar = Node<"float">;
type RGBNode = Node<"vec3">;
const viewDepth = positionView.z.negate();
const view = positionViewDirection;
const normal = normalViewGeometry;
const bitangent = normal.cross(tangentView).normalize().mul(attribute("tangent", "vec4").w);
const white = vec3(1);
const black = vec3(0);

function texcoord(set = 0): Node<"vec2"> {
    if (set === 0) return uv();
    return set <= 3 ? uv(set) : attribute(`texcoord_${set}`, "vec2");
}

export function material(name: string) {
    const mat = new MeshBasicNodeMaterial();
    mat.name = name;
    return mat;
}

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

// Material branches run once while building the graph. Only the selected maps are bound.
function surface(spec: MaterialSpec, profile: Profile, maps: Textures, targets: Targets, u: Uniforms) {
    const mat = material(spec.label);
    const { kind } = spec;
    const mask = spec.visibility && texture(maps.get(spec.visibility), uv()).g;
    const st = spec.parallax ? face.eyeCoords({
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
    let direct: Scalar = diffuse;
    let visibility: Scalar = float(1);
    // Light before screen-space shadows; their tint is strongest where the surface was lit.
    let unshadowed: Scalar = float(1);
    let albedo: RGBNode = base.rgb;
    let metal: Scalar = float(0);
    let cap: Node<"vec4"> = vec4(1);
    let alpha: Scalar = float(1);

    if (kind === "hair") {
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
                visibility = mix(1, depth.headwearVisibility({
                    depthMap: texture(targets.hat.texture), st: screenUV,
                    depth: viewDepth, distance: profile.headwear,
                }), u.shadows);
                unshadowed = direct;
                direct = direct.mul(visibility);
            }
        }
        albedo = spec.bands ? hairHighlights(maps, spec.bands, albedo, hm, direct, u) :
            mix(albedo, albedo.mul(2).add(0.05), hm.r.add(direct).sub(1).max(0).mul(smoothstep(0.5, 1, nv)).mul(0.5));
    } else if (kind === "face" && spec.sdf && spec.faceMask) {
        const coords = face.faceCoords({ st: uv(), n, l: u.light });
        const sdf = texture(maps.get(spec.sdf), coords).r;
        visibility = mix(1, depth.bangsVisibility({
            depthMap: texture(targets.bangs.texture), st: screenUV, depth: viewDepth,
            n, l: u.light, mask: texture(maps.get(spec.faceMask), uv()).r,
        }), u.shadows);
        unshadowed = direct.mul(face.faceShade({ sdf, n, l: u.light, width: spec.width ?? 0.025 }));
        direct = unshadowed.mul(visibility);
    } else if (kind === "body") {
        const ftm = spec.ftm ? texture(maps.get(spec.ftm), uv()).g : float(0);
        if (spec.normal && spec.matcap) {
            metal = body.metalMask({ pack: packed, mask: ftm, useAlpha: Number(spec.useNormalAlpha) });
            cap = texture(maps.get(spec.matcap, "color"), body.matcapCoords({ n, v: view, l: u.light }));
        }
        if (spec.subsurface || spec.skin) {
            const skin = spec.ftm ? ftm.lessThanEqual(0).select(1, 0) :
                spec.idMap ? texture(maps.get(spec.idMap), uv()).r : float(0);
            albedo = body.scatter({
                rgb: albedo, nl, diffuse, skin, metal, midTint: u.midTint,
                fabricTint: spec.subsurface ? vec3(...spec.subsurface) : black,
                skinTint: spec.skin ? vec3(...spec.skin) : black,
            });
        }
        if (!spec.useAlphaMask) {
            mat.transparent = true;
            alpha = base.a;
        }
    } else if (kind === "fur") {
        mat.transparent = true;
        mat.depthWrite = false;
        mat.side = DoubleSide;
        alpha = base.r.mul(dot(n, view).abs().oneMinus().max(0).pow(3.25));
    }
    const rim = depth.rimLight({
        depthMap: texture(targets.depth.texture), st: screenUV, depth: viewDepth, n, l: u.light, v: view, width: u.rim,
    }).mul(u.rim.greaterThan(0).select(1, 0));
    let rgb = lighting.shadeSurface({
        rgb: albedo, n, v: view, l: u.light, direct, rim, lightTint: u.lightTint, shadowTint: u.shadowTint,
        ambientTint: u.ambientTint, rimTint: u.rimTint, strength: u.strength, invRough: packed.a.oneMinus(),
        metal, cap, brightness: spec.metallicBrightness ?? 1,
    });
    if (kind === "face" || (spec.part === "Bangs" && profile.headwear)) {
        const [brightness, saturation] = spec.shadowGrade ?? [0.75, 1.5];
        rgb = mix(rgb, lighting.chroma({ rgb: rgb.mul(brightness), amount: saturation }),
            visibility.oneMinus().mul(unshadowed.oneMinus()));
    }
    if (spec.emission) {
        rgb = rgb.mul(mix(white, vec3(...spec.emission).mul(1.1), base.a.greaterThanEqual(0.8).select(0.97, 0)));
    }
    rgb = lighting.grade({ rgb: rgb.add(highlight), exposure: u.exposure, saturation: u.saturation });
    const scroll = vec2(u.time, u.time.negate()).mul(spec.speed ?? -0.04);
    if (spec.sparkle && spec.milk) {
        const noise = texture(maps.get(spec.milk, "pattern"), view.xy.mul(spec.starTiling ?? 4).add(scroll)).rgb;
        const spark = texture(maps.get(spec.sparkle, "mask"), view.xy.mul(8).add(scroll)).r;
        const amount = kind === "fx" ? float(1) : spec.milkMask ? texture(maps.get(spec.milkMask), uv()).g : float(0);
        const stars = special.starField({ rgb: base.rgb, noise, spark, mask: amount,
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
    const final = lighting.inspectMode({
        color: rgb, albedo: base.rgb, n, depth: viewDepth, distance: u.distance, mode: u.mode,
    });
    mat.fragmentNode = Fn(() => {
        if (mask) mask.lessThan(0.999).discard();
        if (spec.greenCut) base.rgb.distance(vec3(0, 1, 0)).lessThan(spec.greenCut).discard();
        if (kind === "fx") base.a.lessThan(0.8).discard();
        return vec4(final, alpha);
    })();

    let overlay;
    if (spec.faceMask || spec.eyeMask) {
        overlay = material("Overlay " + spec.label);
        overlay.fragmentNode = face.eyeOverlay({
            rgb: base.rgb.add(highlight),
            mask: spec.faceMask ? texture(maps.get(spec.faceMask), uv()).r : 0,
            brow: spec.eyebrows ? texture(maps.get(spec.eyebrows), uv()).r : 0,
            iris: spec.eyeMask ? texture(maps.get(spec.eyeMask), st).r : -1,
        });
    }
    return { mat, overlay };
}

function ink(spec: MaterialSpec, maps: Textures, u: Uniforms, hasColor: boolean) {
    const line = spec.outline!;
    const mat = material("Outline " + spec.label);
    mat.side = BackSide;
    mat.transparent = true;
    const weight = line.weight ?? (hasColor ? attribute("color", "vec3").g : 0.25);
    const position = outline.outlinePosition({
        p: modelViewMatrix.mul(vec4(positionLocal, 1)).xyz, n: modelNormalMatrix.mul(normalLocal).normalize(),
        weight, width: line.width, minimum: line.min, scale: u.outline, baseline: u.distance.mul(0.5),
    });
    mat.vertexNode = cameraProjectionMatrix.mul(vec4(position, 1));
    const base = texture(maps.get(spec.base, "color"), uv()).rgb;
    const tint = line.color ? vec3(...line.color) : black;
    // The reference shades outlines with the surface lighting (no rim, no texture detail).
    const n = normalViewGeometry;
    const light = lighting.shadeSurface({
        rgb: white, n, v: view, l: u.light, direct: lighting.diffuseBand({ nl: dot(n, u.light).max(0), occlusion: 1 }),
        rim: 0, lightTint: u.lightTint, shadowTint: u.shadowTint, ambientTint: u.ambientTint, rimTint: u.rimTint,
        strength: u.strength, invRough: 1, metal: 0, cap: vec4(1), brightness: 1,
    });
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

export function depthMaterial(mask?: Scalar) {
    const mat = material("View distance");
    mat.side = DoubleSide;
    mat.fragmentNode = Fn(() => {
        if (mask) mask.lessThan(0.999).discard();
        return vec4(viewDepth, 0, 0, 1);
    })();
    return mat;
}

export function makeMaterials(profile: Profile, maps: Textures, targets: Targets, u: Uniforms, hasColor: boolean) {
    const hidden = material("Hidden");
    hidden.visible = false;
    const opaque = depthMaterial();
    const slots = profile.materials.map(spec => {
        if (spec.label === "BengdaiHair02") return { mat: hidden, depth: hidden, overlay: hidden, outline: hidden };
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
