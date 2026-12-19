import {
    AnimationMixer, BackSide, Box3, DoubleSide, Group, LoadingManager, MathUtils, Mesh, MeshStandardMaterial, Vector3,
    type Material, type Object3D, type SkinnedMesh, type Texture,
} from "three/webgpu";
import {
    cameraProjectionMatrix, dot, float, Fn, modelNormalMatrix, modelViewMatrix,
    normalLocal, normalMap, normalViewGeometry, positionLocal, positionView, positionViewDirection,
    screenUV, texture, uniform, uv, vec3, vec4,
} from "three/tsl";
import type { Node } from "three/webgpu";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { depth, lighting, outline } from "./bindings";
import { catalog } from "./catalog";
import { depthMaterial, material } from "./materials";
import type { Character, Pass } from "./character";
import type { Targets } from "./targets";
import type { Uniforms } from "./uniforms";

// The depth-based effects (rim gap, outline width, near fade) are tuned for the game models,
// which are about 150 units (centimetres) tall. Generic models are scaled to that height.
const HEIGHT = 150;
const OUTLINE_WIDTH = 0.1;
const OUTLINE_WEIGHT = 0.3;
const viewDepth = positionView.z.negate();
const view = positionViewDirection;

type Passes = Record<Pass | "outline", Material>;
export type ModelSource = Blob | ArrayBuffer | string;

function sample(map: Texture | null, fallback: Node<"vec4">): Node<"vec4"> {
    return map ? texture(map, uv(map.channel)) : fallback;
}

/** Toon shading for a glTF metallic-roughness material, using the same WGSL functions as the game profiles. */
function surface(src: MeshStandardMaterial, targets: Targets, u: Uniforms) {
    const mat = material("Toon " + (src.name || "material"));
    const base = sample(src.map, vec4(1)).mul(vec4(uniform(src.color), src.opacity));
    const n = src.normalMap ? normalMap(texture(src.normalMap, uv(src.normalMap.channel)), uniform(src.normalScale)) : normalViewGeometry;
    const nl = dot(n, u.light).max(0);
    const direct = lighting.diffuseBand({ nl, occlusion: 1 });
    const roughness = sample(src.roughnessMap, vec4(1)).g.mul(src.roughness);
    const metal = sample(src.metalnessMap, vec4(1)).b.mul(src.metalness).greaterThan(0.5).select(1, 0);
    const rim = depth.rimLight({
        depthMap: texture(targets.depth.texture), st: screenUV, depth: viewDepth, n, l: u.light, v: view, width: u.rim,
    }).mul(u.rim.greaterThan(0).select(1, 0));
    let rgb = lighting.shadeSurface({
        rgb: base.rgb, n, v: view, l: u.light, direct, rim, lightTint: u.lightTint, shadowTint: u.shadowTint,
        ambientTint: u.ambientTint, rimTint: u.rimTint, strength: u.strength, invRough: roughness.oneMinus(),
        metal, cap: vec4(1, 1, 1, 0.5), brightness: 0.4,
    });
    // glTF occlusion strength interpolates from unoccluded to the sampled red channel.
    if (src.aoMap) {
        const ao = texture(src.aoMap, uv(src.aoMap.channel)).r;
        rgb = rgb.mul(ao.sub(1).mul(src.aoMapIntensity).add(1));
    }
    if (src.emissiveIntensity > 0 && (src.emissiveMap || src.emissive.getHex())) {
        rgb = rgb.add(sample(src.emissiveMap, vec4(1)).rgb.mul(vec3(src.emissive.r, src.emissive.g, src.emissive.b)).mul(src.emissiveIntensity));
    }
    rgb = lighting.grade({ rgb, exposure: u.exposure, saturation: u.saturation });
    const final = lighting.inspectMode({ color: rgb, albedo: base.rgb, n, depth: viewDepth, distance: u.distance, mode: u.mode });
    const cutoff = src.alphaTest;
    mat.fragmentNode = Fn(() => {
        if (cutoff > 0) base.a.lessThan(cutoff).discard();
        return vec4(final, src.transparent ? base.a : float(1));
    })();
    mat.transparent = src.transparent;
    mat.depthWrite = src.depthWrite;
    mat.side = src.side;
    return mat;
}

function ink(src: MeshStandardMaterial, u: Uniforms) {
    const mat = material("Outline " + (src.name || "material"));
    mat.side = BackSide;
    const position = outline.outlinePosition({
        p: modelViewMatrix.mul(vec4(positionLocal, 1)).xyz, n: modelNormalMatrix.mul(normalLocal).normalize(),
        weight: OUTLINE_WEIGHT, width: OUTLINE_WIDTH, minimum: 0, scale: u.outline, baseline: u.outlineBaseline,
    });
    mat.vertexNode = cameraProjectionMatrix.mul(vec4(position, 1));
    const base = sample(src.map, vec4(1)).rgb.mul(uniform(src.color));
    const n = normalViewGeometry;
    const light = lighting.shadeSurface({
        rgb: vec3(1), n, v: view, l: u.light, direct: lighting.diffuseBand({ nl: dot(n, u.light).max(0), occlusion: 1 }),
        rim: 0, lightTint: u.lightTint, shadowTint: u.shadowTint, ambientTint: u.ambientTint, rimTint: u.rimTint,
        strength: u.strength, invRough: 1, metal: 0, cap: vec4(1), brightness: 1,
    });
    const rgb = outline.outlineColor({ base, ink: vec3(0), blend: 0, burn: 1, light });
    const cutoff = src.alphaTest;
    const alpha = sample(src.map, vec4(1)).a.mul(src.opacity);
    mat.fragmentNode = Fn(() => {
        if (cutoff > 0) alpha.lessThan(cutoff).discard();
        return vec4(rgb, 1);
    })();
    return mat;
}

function asStandard(source: Material) {
    if (source instanceof MeshStandardMaterial) return source;
    // Unlit or legacy materials: keep their colour and texture, with default PBR terms.
    const m = source as Material & Partial<Pick<MeshStandardMaterial, "map" | "color">>;
    const standard = new MeshStandardMaterial({ map: m.map ?? null, transparent: source.transparent,
        alphaTest: source.alphaTest, side: source.side, opacity: source.opacity });
    if (m.color) standard.color.copy(m.color);
    standard.name = source.name;
    return standard;
}

async function readModel(source: ModelSource, signal: AbortSignal) {
    const manager = new LoadingManager();
    const loader = new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder);
    let data: ArrayBuffer;
    let base = "";
    if (typeof source === "string") {
        const url = new URL(source, location.href);
        if (!["http:", "https:"].includes(url.protocol)) throw new Error("模型链接只支持 HTTP 或 HTTPS");
        const response = await fetch(url, { signal });
        if (!response.ok || response.status === 204) throw new Error(`模型读取失败 · HTTP ${response.status}`);
        base = new URL(".", response.url).href;
        data = await response.arrayBuffer();
    } else {
        // Dropped files have no base URL. Never resolve their dependencies against the viewer.
        manager.setURLModifier(url => {
            if (/^(data|blob):/i.test(url)) return url;
            throw new Error("本地模型需内嵌所有资源，请使用 GLB 或自包含的 glTF");
        });
        data = source instanceof Blob ? await source.arrayBuffer() : source;
    }
    signal.throwIfAborted();
    return loader.parseAsync(data, base);
}

/** Fit the nearest side of the bounding box in the vertical and horizontal fields of view. */
function framing(size: Vector3) {
    const target = new Vector3();
    const cameraPosition = new Vector3(0, 0, 1);
    let { x: width, y: height, z: depth } = size;
    // View a horizontal or side-facing plane from its broad side, not edge-on.
    if (height < depth * 0.01 && height <= width) {
        [height, depth] = [depth, height];
        cameraPosition.set(0, 1, 0.001).normalize();
    } else if (width < depth * 0.01) {
        [width, depth] = [depth, width];
        cameraPosition.set(1, 0, 0);
    }
    const span = Math.max(width, height);
    const distance = depth * 0.5 + span * 0.56 / Math.tan(MathUtils.degToRad(catalog.fov * 0.5));
    const fitZoom = (aspect: number) => span / Math.max(height, width / aspect);
    cameraPosition.multiplyScalar(distance);
    return { target, cameraPosition, distance, fitZoom };
}

/**
 * Load a glTF 2.0 model (GLB or self-contained glTF, optional EXT_meshopt_compression) and shade
 * it with the toon pipeline. Face SDFs, hair bands and see-through bangs need the game's extra
 * textures, so generic models use the body path: banded diffuse, Blinn-Phong highlights, Fresnel,
 * screen-space rim light, colour-burn outlines and bloom.
 */
export async function loadGeneric(source: ModelSource, name: string, targets: Targets, u: Uniforms,
    signal: AbortSignal): Promise<Character> {
    const gltf = await readModel(source, signal);
    const model = gltf.scene;
    const found: Mesh[] = [];
    model.traverse((node: Object3D) => { if ((node as Mesh).isMesh) found.push(node as Mesh); });
    const sources = new Set(found.flatMap(mesh => mesh.material));
    function releaseModel() {
        for (const geometry of new Set(found.map(mesh => mesh.geometry))) geometry.dispose();
        for (const skeleton of new Set(found.map(mesh => (mesh as SkinnedMesh).skeleton))) skeleton?.dispose();
        const textures = new Set<Texture>();
        for (const src of sources) {
            for (const value of Object.values(src)) if (value?.isTexture) textures.add(value);
            src.dispose();
        }
        for (const t of textures) t.dispose();
        for (const image of new Set([...textures].map(t => t.image))) {
            if (typeof ImageBitmap !== "undefined" && image instanceof ImageBitmap) image.close();
        }
    }
    if (signal.aborted) {
        releaseModel();
        signal.throwIfAborted();
    }
    model.updateMatrixWorld(true);
    const bounds = new Box3().setFromObject(model, true);
    const size = bounds.getSize(new Vector3());
    if (!found.length || !Number.isFinite(size.lengthSq()) || size.lengthSq() === 0) {
        releaseModel();
        throw new Error("模型没有可渲染的网格");
    }
    const root = new Group();
    root.name = name;
    root.add(model);
    root.scale.setScalar(HEIGHT / Math.max(size.y, size.x * 0.5, size.z * 0.5));
    root.position.copy(bounds.getCenter(new Vector3())).multiply(root.scale).negate();
    root.updateMatrixWorld(true);

    const created = new Set<Material>();
    const meshes: { mesh: Mesh; lines: Mesh; passes: Passes[] }[] = [];
    const hidden = material("Hidden");
    hidden.visible = false;
    const opaque = depthMaterial();
    created.add(hidden).add(opaque);
    let triangles = 0;
    for (const mesh of found) {
        if (!mesh.geometry.hasAttribute("normal")) mesh.geometry.computeVertexNormals();
        const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        const passes = list.map(src => {
            const standard = asStandard(src);
            const color = surface(standard, targets, u);
            const cut = standard.alphaTest > 0 || standard.transparent;
            const depthPass = cut ? depthMaterial(sample(standard.map, vec4(1)).a.mul(standard.opacity)
                .greaterThan(Math.max(standard.alphaTest, 0.5)).select(1, 0)) : opaque;
            const p: Passes = { color, depth: depthPass, outline: standard.transparent ? hidden : ink(standard, u),
                bangs: hidden, hat: hidden, eyes: hidden };
            if (standard !== src) standard.dispose();
            for (const m of Object.values(p)) created.add(m);
            if (cut) depthPass.side = DoubleSide;
            return p;
        });
        const geometry = mesh.geometry;
        triangles += (geometry.index?.count ?? geometry.attributes.position.count) / 3;
        mesh.frustumCulled = false;
        const lines = mesh.clone(false);
        lines.morphTargetInfluences = mesh.morphTargetInfluences;
        lines.renderOrder = 1;
        // Parent the outline to its source so local transform animation moves both.
        lines.name = "";
        lines.matrixAutoUpdate = false;
        lines.matrix.identity();
        mesh.add(lines);
        meshes.push({ mesh, lines, passes });
    }

    const mixer = new AnimationMixer(model);
    if (gltf.animations[0]) mixer.clipAction(gltf.animations[0]).play();
    mixer.update(0);
    const { target, cameraPosition, distance, fitZoom } = framing(size.multiply(root.scale));
    const choose = (pass: Pass, showLines = false) => {
        for (const { mesh, lines, passes } of meshes) {
            const pick = (p: Passes, key: Pass | "outline") => p[key];
            mesh.material = Array.isArray(mesh.material) ? passes.map(p => pick(p, pass)) : pick(passes[0], pass);
            lines.material = Array.isArray(mesh.material) ? passes.map(p => pick(p, "outline")) : pick(passes[0], "outline");
            lines.visible = showLines;
        }
    };
    choose("color");

    return {
        root, cameraPosition, referencePosition: cameraPosition.clone(), target, distance, fitZoom, outlineBaseline: distance * 0.5,
        passes: new Set<Pass>(), triangles, materialCount: sources.size, clips: gltf.animations.length,
        update(dt: number) {
            if (dt) mixer.update(dt);
            root.updateMatrixWorld(true);
            return 0;
        },
        reset() { mixer.setTime(0); },
        choose,
        dispose() {
            mixer.stopAllAction();
            mixer.uncacheRoot(model);
            root.removeFromParent();
            for (const m of created) m.dispose();
            releaseModel();
        },
    };
}
