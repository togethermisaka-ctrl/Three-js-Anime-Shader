import { AnimationMixer, DoubleSide, FrontSide, MathUtils, type Node, type SkinnedMesh, type Skeleton } from "three/webgpu";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import {
    faceDirection, float, Fn, normalViewGeometry, positionViewDirection, screenSize, screenUV, texture, uv, vec2,
    mix, vec3, vec4,
} from "three/tsl";
import { fx } from "./bindings";
import { asset, type PropLayer, type PropSpec } from "./catalog";
import { material } from "./materials/common";
import type { Textures } from "./textures";
import type { Uniforms } from "./uniforms";

/** Props of one character; drawn in the color pass only. */
export interface Props {
    update(dt: number): void;
    reset(): void;
    /** Only the color pass draws props. */
    show(visible: boolean): void;
    dispose(): void;
}

type Vec4 = [number, number, number, number];
const v4 = (x: Vec4) => vec4(...x);

// One prop layer, following shaders/props/Shorekeeper/fragmentShader.glsl.
function layerMaterial(spec: PropSpec, layer: PropLayer, maps: Textures, u: Uniforms) {
    const mat = material(`${spec.name} · ${layer.kind}`);
    const { vec, scalar: s, use, tuning: t } = layer;
    const map = (slot: keyof PropLayer["textures"]) => {
        const path = layer.textures[slot];
        return path ? texture(maps.get(`../${spec.folder}${path}`, "mask")) : undefined;
    };
    const sample = (slot: keyof PropLayer["textures"], st: Node<"vec2">) => map(slot)?.sample(st) ?? vec4(1);
    const select = (sw: Vec4) => fx.selectUV({ sw: v4(sw), uv0: uv(), uv1: uv(1), uv2: uv(2), uv3: uv(3) });
    const glow = layer.kind === "glow";

    const n = normalViewGeometry.normalize().mul(faceDirection);
    const nv = n.dot(positionViewDirection).clamp(0, 1);
    const screen = fx.screenCoords({ screen: screenUV, aspect: screenSize.x.div(screenSize.y) });
    const time = u.time;
    const transform = (st: Node<"vec2">, p: Vec4, turns: number, offset = vec2(0)) =>
        fx.transformUV({ uv: st, p: v4(p), offset, turns, time });

    const warp: Node<"float"> = use.noise ? sample("Noise", mix(select(vec.Noise_UVSwitch), screen, s.Noise_bScreenUV).mul(vec2(vec.Noise_UV[0], vec.Noise_UV[1]))
        .add(vec2(vec.Noise_UV[2], vec.Noise_UV[3]).mul(time))).r
        .add(s.Noise_Offset).mul(s.Noise_Strength * t.noiseWarp) : float(0);

    const baseUV = transform(select(vec.Base_UVSwitch), vec.Base_UV, s.Base_Rotation,
        vec2(vec.Base_UV_Offset[0], vec.Base_UV_Offset[1])).add(warp.mul(s.Base_NoiseStrength));
    const base = sample("Base", baseUV);
    const tint = vec3(vec.Base_ColorTint[0], vec.Base_ColorTint[1], vec.Base_ColorTint[2]);
    let col: Node<"vec3"> = fx.refine({ c: base.rgb, r: v4(vec.Base_Refine), strength: t.refineStrength }).mul(tint);
    let alpha: Node<"float"> = mix(float(1), base.a, vec.Base_AlphaSwitch[3]).clamp(0, 1).mul(s.Base_Alpha_Multiply);

    if (use.second) {
        const st = transform(mix(select(vec.Second_UVSwitch), screen, s.Second_bScreenUV), vec.Second_UV, s.Second_Rotation);
        const second = sample("Second", st);
        // The glow layer's second texture is a flat colour ramp that tints the pattern.
        col = glow ? col.mul(second.rgb) : fx.layerSecond({
            col, sec: second, tint, control: v4(vec.Second_Contorl), gainScale: t.secondGainScale,
            addSecond: s.Base_bAddSecond,
        });
    }
    const emissive = mix(float(s.Base_Emissive_Add), base.dot(v4(vec.Base_EmissiveSwitch)), s.Base_bUseChannelAsEmissive);

    let mask: Node<"float"> = float(1);
    if (use.mask) {
        const st = transform(select(vec.Mask_UVSwitch), vec.Mask_UV, s.Mask_Rotation).add(warp.mul(s.Mask_NoiseStrength));
        mask = fx.maskValue({ t: sample("Mask", st), sw: v4(vec.Mask_AlphaSwitch), invert: s.Mask_Invert,
            multiply: s.Mask_Alpha_Multiply });
    }
    alpha = alpha.mul(mask);

    let edge: Node<"float"> = float(0);
    if (use.dissolve) {
        const st = transform(select(vec.Dissolve_UVSwitch), vec.Dissolve_UV, s.DIssolve_Rotation)
            .add(warp.mul(s.Dissolve_NoiseStrength));
        const d = fx.dissolve({ ramp: sample("Dissolve", st).a, mask, maskLerp: s.Dissolve_MaskLerp,
            amount: s.Dissolve_Dissolve, softness: s.Dissolve_Smooth });
        alpha = alpha.mul(d.x);
        edge = d.y;
    }

    const rgb = glow
        ? fx.glowColor({ col, emissive, lift: t.colorLift, rim: vec3(vec.Rim_Color[0], vec.Rim_Color[1], vec.Rim_Color[2]),
            nv, range: s.Rim_Range, intensity: s.Rim_Intensity * t.rimScale })
        : fx.toonBody({ col, n, light: vec3(...t.lightDirView), ramp: vec2(...t.toonRamp),
            shadow: vec3(...t.shadowColor), emissive });
    const final = fx.finish({ c: rgb, edgeColor: vec3(vec.Dissolve_EdgeColor[0], vec.Dissolve_EdgeColor[1],
        vec.Dissolve_EdgeColor[2]), edge, exposure: spec.grade.exposure, gamma: spec.grade.gamma });

    const cutoff = layer.clip;
    mat.fragmentNode = Fn(() => {
        if (!glow) alpha.lessThan(cutoff).discard(); // BLEND_Masked
        return vec4(final, glow ? alpha.mul(t.glowOpacityGain).clamp(0, 1) : float(1));
    })();
    mat.side = layer.twoSided ? DoubleSide : FrontSide;
    mat.transparent = layer.translucent;
    mat.depthWrite = !layer.translucent;
    return mat;
}

/** Load the props of a profile and attach their Root bones to the character skeleton. */
export async function loadProps(specs: PropSpec[], skeleton: Skeleton, maps: Textures, u: Uniforms,
    signal: AbortSignal): Promise<Props> {
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    const parts = await Promise.all(specs.map(async spec => {
        const response = await fetch(asset("gpu/" + spec.model + ".glb"), { signal });
        if (!response.ok || response.status === 204) throw new Error(`道具读取失败 · ${spec.name} · HTTP ${response.status}`);
        const gltf = await loader.parseAsync(await response.arrayBuffer(), "");
        const mesh = gltf.scene.getObjectByProperty("type", "SkinnedMesh") as SkinnedMesh | undefined;
        const root = mesh?.skeleton.getBoneByName("Root");
        const parent = skeleton.getBoneByName(spec.bone);
        if (!mesh || !root || !parent) throw new Error(`道具数据无效 · ${spec.name}`);
        const { geometry } = mesh;
        geometry.clearGroups();
        for (const [start, count, slot] of mesh.userData.groups as [number, number, number][])
            geometry.addGroup(start, count, slot);
        const materials = spec.layers.map(layer => layerMaterial(spec, layer, maps, u));
        if (!Array.isArray(mesh.material)) mesh.material.dispose();
        mesh.material = materials;
        mesh.frustumCulled = false;

        // Same local transform as the WebGL prop system.
        parent.add(root);
        root.scale.setScalar(spec.scale);
        root.rotation.set(...spec.rotation.map(MathUtils.degToRad) as [number, number, number]);
        root.position.set(...spec.position);
        // The skinned mesh keeps its bind matrix; its own transform does not affect skinning.
        parent.add(mesh);

        const mixer = new AnimationMixer(mesh);
        for (const clip of gltf.animations) mixer.clipAction(clip).play();
        mixer.update(0);
        return { mesh, root, materials, mixer };
    }));

    return {
        update(dt: number) {
            if (dt) for (const p of parts) p.mixer.update(dt);
        },
        reset() {
            for (const p of parts) p.mixer.setTime(0);
        },
        show(visible: boolean) {
            for (const p of parts) p.mesh.visible = visible;
        },
        dispose() {
            for (const p of parts) {
                p.mixer.stopAllAction();
                p.mixer.uncacheRoot(p.mesh);
                p.root.removeFromParent();
                p.mesh.removeFromParent();
                for (const m of p.materials) m.dispose();
                p.mesh.geometry.dispose();
                p.mesh.skeleton.dispose();
            }
        },
    };
}
