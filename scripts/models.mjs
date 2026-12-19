import { readFile, mkdir, writeFile, rename, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Box3, MeshStandardMaterial, Vector3 } from "three";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import { FBXLoader } from "../src/three/FBXLoader.js";
import { mergeVertices } from "../src/three/BufferGeometryUtils.js";
import { ensureTangents } from "../src/three/tangents.js";
import { chars } from "../src/config/chars.js";
import { props } from "../src/config/props.js";
import { gltfLoader, selectClip } from "../src/helpers/play-anim.js";
import { compressGeometry, ready } from "./meshopt.mjs";

// The legacy exporter uses only the ArrayBuffer subset of FileReader for binary GLBs.
class BlobReader {
    async readAsArrayBuffer(blob) {
        this.result = await blob.arrayBuffer();
        this.onloadend();
    }
}

export const output = ".generated/models";
const morphs = ["Pupil_Up", "Pupil_Down", "Pupil_R", "Pupil_L", "E_Close"];
const bytes = b => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);

async function compile(id, files) {
    const profile = chars[id];
    const root = new FBXLoader().parse(bytes(files.model), "", morphs, profile.isMmd ? ["color"] : []);
    const mesh = root.getObjectByProperty("type", "SkinnedMesh");
    if (!mesh) throw new Error(`${id} has no skinned mesh`);
    const { geometry, skeleton } = mesh;
    const bounds = new Box3().setFromObject(root).getSize(new Vector3());
    await ensureTangents(geometry, files.tangents && bytes(files.tangents), id);
    mesh.geometry = mergeVertices(geometry);
    const { groups, attributes, index } = mesh.geometry;
    if (!groups.length || groups.some(g => !profile.parts[g.materialIndex]) ||
        groups.reduce((sum, g) => sum + g.count, 0) !== index.count)
        throw new Error(`${id} has unmatched material groups`);
    // glTF normally splits material groups into primitives. Keep one shared skinned mesh
    // so that all material passes reuse a single morph buffer and skeleton.
    root.traverse(node => { node.userData = {}; });
    mesh.userData = {
        groups: groups.map(({start, count, materialIndex}) => [start, count, materialIndex]),
        distance: bounds[profile.camDistAxis] * profile.camDistMult,
    };
    mesh.material = new MeshStandardMaterial();
    for (const name of Object.keys(attributes)) {
        if (/^uv[2-9]$/.test(name)) {
            mesh.geometry.setAttribute(`texcoord_${name.slice(2)}`, attributes[name]);
            mesh.geometry.deleteAttribute(name);
        }
    }

    if (files.pose) {
        for (const [name, data] of Object.entries(JSON.parse(files.pose))) {
            const bone = skeleton.getBoneByName(name);
            if (!bone) continue;
            bone.position.fromArray(data.position).multiplyScalar(profile.scale * 100);
            bone.quaternion.fromArray(data.quaternion);
            bone.scale.fromArray(data.scale);
        }
    }

    const animations = [];
    for (const key of ["body", "hair"]) {
        if (!files[key]) continue;
        const source = await gltfLoader.parseAsync(bytes(files[key]), "");
        const mode = profile.hairAnimSource === "body" ? "all" : key;
        const clip = selectClip(source.animations[0], skeleton, !!profile.startRot, mode,
            profile.hairAnimExcl, profile.hairAnimIncl);
        if (!clip.tracks.length) throw new Error(`No matching ${key} tracks for ${id}`);
        clip.name = key;
        animations.push(clip);
    }
    return exportGlb(root, animations);
}

async function buildModel(id) {
    const profile = chars[id];
    if (!Object.hasOwn(chars, id)) throw new Error("Unknown model");
    const dir = `assets/models/anims/${id}`;
    const hair = profile.hairAnimSource;
    const files = {
        model: await readFile(`assets/models/${id}.fbx`),
        tangents: await readFile(`assets/models/tangents/${id}.bin`).catch(e => {
            if (e.code !== "ENOENT") throw e;
        }),
        pose: profile.startPose && await readFile(`${dir}/${profile.startPose}.json`),
        body: profile.startAnim && await readFile(`${dir}/${profile.startAnim}.glb`),
        hair: hair && hair !== "body" && await readFile(`${dir}/${hair}.glb`),
    };
    return cached(`${output}/${id}.glb`, profile, files, () => compile(id, files), id);
}

// Rebuild only when the inputs, the converter or its dependencies change.
async function cached(target, key, files, build, label) {
    const hash = createHash("sha256").update(JSON.stringify(key));
    for (const file of Object.values(files)) if (file) hash.update(file);
    for (const path of [import.meta.url, "./meshopt.mjs", "../node_modules/meshoptimizer/package.json",
        "../src/three/FBXLoader.js", "../src/three/BufferGeometryUtils.js",
        "../src/three/tangents.js", "../src/helpers/play-anim.js", "../node_modules/three/package.json"])
        hash.update(await readFile(new URL(path, import.meta.url)));
    const fingerprint = hash.digest("hex");
    await mkdir(dirname(target), { recursive: true });
    const signature = `${target}.cache`;
    const previous = await readFile(signature, "utf8").catch(() => "");
    const size = await stat(target).then(s => s.size, () => 0);
    if (size && previous === `${fingerprint}:${size}`) return target;
    const glb = await build();
    const temp = `${target}.${process.pid}.tmp`;
    await writeFile(temp, new Uint8Array(glb));
    await rename(temp, target);
    await writeFile(signature, `${fingerprint}:${glb.byteLength}`);
    console.log(`[models] ${label} • ${(glb.byteLength / 1048576).toFixed(1)} MiB`);
    return target;
}

async function exportGlb(root, animations) {
    await ready;
    const exporter = new GLTFExporter().register(compressGeometry);
    const shim = !globalThis.FileReader;
    if (shim) globalThis.FileReader = BlobReader;
    try {
        return await exporter.parseAsync(root, { binary: true, trs: true, animations, onlyVisible: false });
    } finally {
        if (shim) delete globalThis.FileReader;
    }
}

// Props (Shorekeeper's butterfly) are separate skinned meshes. Their Root bone is attached to a
// character bone at runtime, so only the prop's own bones are animated here.
async function compileProp(prop, files) {
    const root = new FBXLoader().parse(bytes(files.model), "", [], []);
    const mesh = root.getObjectByProperty("type", "SkinnedMesh");
    if (!mesh?.skeleton.getBoneByName("Root")) throw new Error(`${prop.name} has no Root bone`);
    const { geometry } = mesh;
    const groups = geometry.groups.map(({ start, count, materialIndex }) => [start, count, materialIndex]);
    if (!groups.length) groups.push([0, geometry.index?.count ?? geometry.attributes.position.count, 0]);
    root.traverse(node => { node.userData = {}; });
    mesh.userData = { groups };
    mesh.material = new MeshStandardMaterial();
    for (const name of Object.keys(geometry.attributes)) {
        if (/^uv[2-9]$/.test(name)) {
            geometry.setAttribute(`texcoord_${name.slice(2)}`, geometry.attributes[name]);
            geometry.deleteAttribute(name);
        }
    }
    const animations = [];
    if (files.anim) {
        const source = await gltfLoader.parseAsync(bytes(files.anim), "");
        const clip = selectClip(source.animations[0], mesh.skeleton, false, "all", [], [], prop.anim.interpolation);
        clip.name = "prop";
        animations.push(clip);
    }
    return exportGlb(root, animations);
}

async function prepareProp(char, name) {
    const prop = props[char]?.find(p => p.name === name);
    if (!prop) throw new Error("Unknown prop");
    const dir = `assets/models/props/${char}`;
    const files = {
        model: await readFile(`${dir}/${prop.name}.fbx`),
        anim: prop.anim && await readFile(`${dir}/${prop.anim.name}.glb`),
    };
    return cached(`${output}/props/${char}/${prop.name}.glb`, prop, files, () => compileProp(prop, files), prop.name);
}

// Serialize FBX parsing, which has shared parser state and high peak memory usage.
const jobs = new Map();
let pending = Promise.resolve();
function serial(key, build) {
    if (!jobs.has(key)) {
        const job = pending.then(build).finally(() => jobs.delete(key));
        pending = job.catch(() => {});
        jobs.set(key, job);
    }
    return jobs.get(key);
}

export const prepareModel = id => serial(id, () => buildModel(id));
export const preparePropModel = (char, name) => serial(`${char}/${name}`, () => prepareProp(char, name));

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
    const ids = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(chars);
    for (const id of ids) {
        await prepareModel(id);
        for (const prop of props[id] ?? []) await preparePropModel(id, prop.name);
    }
}
