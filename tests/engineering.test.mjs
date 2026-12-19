import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import test from "node:test";
import { BufferGeometry, Float32BufferAttribute, Vector3 } from "three";
import { MeshoptDecoder } from "meshoptimizer/decoder";
import { createCatalog } from "../scripts/catalog.mjs";
import { prepareModel, preparePropModel } from "../scripts/models.mjs";
import { props } from "../src/config/props.js";
import { chars } from "../src/config/chars.js";
import { ensureTangents, validTangents } from "../src/three/tangents.js";

function triangle() {
    return new BufferGeometry()
        .setAttribute("position", new Float32BufferAttribute([0,0,0, 1,0,0, 0,1,0], 3))
        .setAttribute("normal", new Float32BufferAttribute([0,0,1, 0,0,1, 0,0,1], 3))
        .setAttribute("uv", new Float32BufferAttribute([0,0, 1,0, 0,1], 2));
}

function checkFrame(normal, tangent) {
    assert.equal(normal.length / 3, tangent.length / 4);
    assert.ok(validTangents(tangent.buffer, normal.length / 3));
    const n = new Vector3(), t = new Vector3();
    for (let i = 0; i < normal.length / 3; i++) {
        n.fromArray(normal, 3 * i);
        t.fromArray(tangent, 4 * i);
        if (!(Math.abs(n.lengthSq() - 1) < 0.001) || !(t.cross(n).lengthSq() > 1e-8))
            assert.fail(`Degenerate frame at vertex ${i}`);
    }
}

test("a 204, missing, truncated, non-finite or unsigned tangent file is unusable", () => {
    assert.equal(validTangents(undefined, 1), false);
    assert.equal(validTangents(new ArrayBuffer(0), 1), false);
    assert.equal(validTangents(new Float32Array([1, 0, 0]).buffer, 1), false);
    for (const bad of [NaN, Infinity, -Infinity]) {
        assert.equal(validTangents(new Float32Array([0, bad, 0, -1]).buffer, 1), false);
    }
    assert.equal(validTangents(new Float32Array([1, 0, 0, 0]).buffer, 1), false);
    assert.equal(validTangents(new Float32Array([1, 0, 0, -1]).buffer, 1), true);
});

test("the same MikkTSpace fallback works for both renderers and uses UV3 when present", async () => {
    const geo = triangle();
    geo.setAttribute("uv3", new Float32BufferAttribute([0,0, 0,1, 1,0], 2));
    await ensureTangents(geo, new ArrayBuffer(0), "test-204");
    const { normal, tangent } = geo.attributes;
    checkFrame(normal.array, tangent.array);
    assert.ok(Math.abs(tangent.getY(0)) > 0.99);
});

test("valid precomputed frames survive while zero normals and parallel tangents are repaired", async () => {
    const geo = triangle();
    geo.attributes.normal.setXYZ(0, 0, 0, 0);
    const input = new Float32Array([0,0,1,1, 0,0,0,-1, 1,0,0,-1]);
    await ensureTangents(geo, input.buffer, "degenerate");
    const { normal, tangent } = geo.attributes;
    checkFrame(normal.array, tangent.array);
    assert.equal(normal.getZ(0), 1);
    assert.deepEqual([...tangent.array.slice(8)], [1,0,0,-1]);
});

test("all profiles resolve their own material groups, icons, texture files and shared skins", async () => {
    const { models, palettes } = createCatalog();
    assert.equal(palettes.length, 4);
    const expected = Object.entries(chars).flatMap(([id, char]) => [id, ...Object.keys(char.skins)]);
    assert.deepEqual(Object.keys(models), expected);
    assert.equal(models["Galbrena-2"].model, "Galbrena");
    assert.notEqual(models["Galbrena-2"].materials[0].base, models.Galbrena.materials[0].base);
    const textures = new Set();
    for (const [id, profile] of Object.entries(models)) {
        assert.deepEqual(profile.materials.map(m => m.label), chars[profile.model].parts, id);
        assert.ok(profile.materials.some(m => m.kind === "eye" && m.parallax && m.eyeMask), id);
        const clothing = profile.materials.filter(m => m.kind === "body");
        assert.ok(clothing.length && clothing.every(m => m.base), id);
        // The two MMD outfits ship without tangent-space normal maps.
        assert.equal(clothing.some(m => !!m.normal), !chars[profile.model].isMmd, id);
        assert.ok((await stat(`assets/icons/${profile.character}-Wuthering-Waves.png`)).size > 0);
        // Prop textures live under assets/models/<prop folder>/ and are checked below.
        JSON.stringify({ ...profile, props: undefined }, (_, value) => {
            if (typeof value === "string" && value.endsWith(".png")) textures.add(value);
            if (typeof value === "number") assert.ok(Number.isFinite(value), id);
            return value;
        });
    }
    for (const path of textures) assert.ok((await stat("assets/models/textures/" + path)).size > 0, path);
    for (const prop of Object.values(models).flatMap(p => p.props))
        for (const path of prop.layers.flatMap(l => Object.values(l.textures)))
            assert.ok((await stat(`assets/models/${prop.folder}${path}`)).size > 0, path);
});

test("unknown model requests cannot enter the asset compiler", async () => {
    await assert.rejects(prepareModel("../Denia"), /Unknown model/);
    await assert.rejects(prepareModel("constructor"), /Unknown model/);
});

test("cached GLBs decode with intact indices, frames, material groups, clips and morph targets", async t => {
    await MeshoptDecoder.ready;
    for (const [id, char] of Object.entries(chars)) {
        await t.test(id, async () => {
            const job = prepareModel(id);
            assert.equal(job, prepareModel(id));
            const path = await job;
            const file = await readFile(path);
            assert.equal(file.toString("ascii", 0, 4), "glTF");
            assert.equal(file.readUInt32LE(4), 2);
            assert.equal(file.readUInt32LE(8), file.length);
            const end = 20 + file.readUInt32LE(12);
            const gltf = JSON.parse(file.subarray(20, end));
            const bin = file.subarray(end + 8);
            assert.equal(gltf.buffers[0].byteLength, bin.length);
            assert.ok(gltf.extensionsRequired.includes("EXT_meshopt_compression"));
            const { extras, mesh, skin } = gltf.nodes.find(n => n.skin !== undefined && n.mesh !== undefined);
            assert.ok(extras.distance > 0);
            assert.ok(gltf.skins[skin].joints.length > 0);
            const { primitives } = gltf.meshes[mesh];
            assert.equal(primitives.length, 1);
            const { attributes: a, targets, indices } = primitives[0];
            assert.equal(targets.length, 5);
            assert.equal(gltf.animations?.length ?? 0, Number(!!char.startAnim)
                + Number(!!char.hairAnimSource && char.hairAnimSource !== "body"));
            const vertices = gltf.accessors[a.POSITION].count;
            let cursor = 0;
            for (const [start, count, slot] of extras.groups) {
                assert.equal(start, cursor);
                assert.ok(count > 0 && count % 3 === 0 && char.parts[slot]);
                cursor += count;
            }
            assert.equal(cursor, gltf.accessors[indices].count);
            function decode(index) {
                const accessor = gltf.accessors[index];
                const view = gltf.bufferViews[accessor.bufferView];
                const ext = view.extensions.EXT_meshopt_compression;
                assert.equal(ext.count, accessor.count);
                assert.equal(view.byteLength, ext.count * ext.byteStride);
                const data = new Uint8Array(view.byteLength);
                const source = bin.subarray(ext.byteOffset, ext.byteOffset + ext.byteLength);
                MeshoptDecoder.decodeGltfBuffer(data, ext.count, ext.byteStride, source, ext.mode);
                if (index === indices) return ext.byteStride === 4 ? new Uint32Array(data.buffer) : new Uint16Array(data.buffer);
                assert.equal(accessor.count, vertices);
                return new Float32Array(data.buffer);
            }
            assert.ok(decode(indices).every(i => i < vertices));
            checkFrame(decode(a.NORMAL), decode(a.TANGENT));
            assert.ok(decode(a.POSITION).every(Number.isFinite));
            for (const morph of targets) assert.ok(decode(morph.POSITION).every(Number.isFinite));
        });
    }
});

test("prop GLBs keep their Root bone, material groups, extra UV sets and clip", async () => {
    for (const [char, list] of Object.entries(props)) {
        for (const prop of list) {
            const file = await readFile(await preparePropModel(char, prop.name));
            const end = 20 + file.readUInt32LE(12);
            const gltf = JSON.parse(file.subarray(20, end));
            const node = gltf.nodes.find(n => n.skin !== undefined && n.mesh !== undefined);
            const joints = gltf.skins[node.skin].joints.map(j => gltf.nodes[j].name);
            assert.ok(joints.includes("Root"), prop.name);
            assert.ok(node.extras.groups.length >= 2, prop.name);
            const { attributes } = gltf.meshes[node.mesh].primitives[0];
            for (const set of [0, 1, 2, 3]) assert.ok(`TEXCOORD_${set}` in attributes, `${prop.name} TEXCOORD_${set}`);
            assert.equal(gltf.animations?.length ?? 0, Number(!!prop.anim), prop.name);
        }
    }
});
