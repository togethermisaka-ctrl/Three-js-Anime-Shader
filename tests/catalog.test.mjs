import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createCatalog } from "../scripts/catalog.mjs";
import { materialRules } from "../src/config/materials.js";

const { models, palettes } = createCatalog();
const find = (id, label) => models[id].materials.find(m => m.label === label);

test("character rules are data: no model ids are special-cased in the catalog builder", async () => {
    const source = await readFile(new URL("../scripts/catalog.mjs", import.meta.url), "utf8");
    for (const id of Object.keys(models)) assert.ok(!source.includes(`"${id}"`), `${id} is hard-coded`);
});

test("rules apply per part and texture-only skins inherit their model's rules", () => {
    assert.equal(find("Iuno", "Up").metallicBrightness, 1.4);
    assert.equal(find("Denia", "Up").greenCut, 0.55);
    assert.equal(find("Denia_3", "Cloth").greenCut, 0);
    assert.equal(find("Denia_4", "BengdaiHair02").hidden, true);
    assert.equal(find("Denia_4", "Hair").hidden, false);
    for (const id of ["Galbrena", "Galbrena-2"]) {
        assert.equal(find(id, "Up").subsurface, undefined, id);
        assert.equal(find(id, "Tacet").uvSet, 0, id);
    }
    assert.ok(find("Galbrena", "Cloth").subsurface, "Only Up and Down drop subsurface colours");
    assert.equal(find("Augusta", "Tacet").uvSet, 4);
    assert.deepEqual(find("Shorekeeper", "Bangs").shadowGrade, [0.8, 1.4]);
});

test("Aemeath uses the heart depth map and the non-emissive accessory material", () => {
    const heart = find("Aemeath", "Fx");
    assert.equal(heart.kind, "heart");
    assert.match(heart.heartMap, /Heart_ID\.png$/);
    assert.equal(heart.sparkle, undefined);
    assert.equal(find("Denia_2", "Fx").kind, "fx");
    assert.deepEqual(find("Aemeath", "Bangs").offset, [0.17619, 0.869602, 1.623412]);
    for (const part of ["Up", "Down", "Item"]) {
        const m = find("Aemeath", part);
        assert.equal(m.kind, "body");
        assert.equal(m.useNormalAlpha, false);
        assert.equal(m.ftm, undefined);
        assert.equal(m.solidShadow.length, 3);
    }
    assert.equal(find("Aemeath", "Item").emission, undefined);
});

test("face masks and linear palette colors survive catalog serialization", () => {
    for (const id of Object.keys(models)) assert.equal(find(id, "Face").earMask, "Face/Face_EarMask.png");
    for (const p of JSON.parse(JSON.stringify(palettes))) {
        for (const key of ["lightTint", "shadowTint", "midTint", "rimTint", "ambientTint"]) {
            assert.equal(p[key].length, 3);
            assert.ok(p[key].every(Number.isFinite));
        }
        for (let i = 0; i < 3; i++)
            assert.ok(Math.abs(p.midTint[i] - (p.lightTint[i] + p.shadowTint[i]) / 2) < 1e-6);
    }
});

test("star layers only appear where the WebGL viewer enables them", () => {
    const withFx = Object.entries(models).flatMap(([id, p]) => p.materials.filter(m => m.fx).map(m => `${id}/${m.label}`));
    assert.deepEqual(withFx.sort(), ["Denia/Down", "Denia/Hair", "Denia_2/Down", "Denia_2/Hair", "Denia_4/Hair"]);
    assert.equal(find("Denia_2", "Hair").starTiling, 6);
    assert.equal(find("Denia", "Down").starTiling, 4);
});

test("hair band noise offsets come from the exported UseNoiseOffset scalars", () => {
    const offsets = Object.values(models).flatMap(p => p.materials.map(m => m.bands?.noiseOffset).filter(Boolean));
    assert.ok(offsets.length > 0);
    assert.ok(offsets.some(v => v.some(x => x !== 0)), "All noise offsets are zero");
});

test("unknown rule keys fail the build", async () => {
    const original = materialRules.Iuno;
    materialRules.Iuno = { ...original, Up: { metalicBrightness: 2 } };
    try {
        assert.throws(() => createCatalog(), /Unknown material rule metalicBrightness/);
    } finally {
        materialRules.Iuno = original;
    }
});

test("Shorekeeper's butterfly resolves to a masked body layer and a translucent glow layer", () => {
    const [prop, ...rest] = models.Shorekeeper.props;
    assert.equal(rest.length, 0);
    assert.equal(prop.bone, "Bone_Piao082_R");
    assert.deepEqual(prop.layers.map(l => [l.kind, l.translucent, l.twoSided]), [["body", false, true], ["glow", true, true]]);
    assert.deepEqual(prop.layers[1].use, { noise: true, second: true, mask: false, dissolve: true });
    // Exported scalars override the defaults; missing ones keep them.
    assert.equal(prop.layers[1].scalar.Base_Alpha_Multiply, 0.5);
    assert.equal(prop.layers[1].scalar.Base_Rotation, 0);
    for (const id of Object.keys(models)) if (id !== "Shorekeeper") assert.deepEqual(models[id].props, []);
});

test("both renderers read every material rule", async () => {
    const { applyMaterialRules } = await import("../src/helpers/material-rules.js");
    const { rulesFor } = await import("../src/config/materials.js");
    // A texture-only skin inherits its model's rules; part entries win over "*".
    assert.deepEqual(rulesFor("Galbrena", "Galbrena-2", "Up"), { subsurface: null, skin: null });
    assert.deepEqual(rulesFor("Iuno", "Iuno", "Tacet"), { metallicBrightness: 1.4, kind: "other" });
    for (const [model, parts] of Object.entries(materialRules)) {
        for (const label of Object.keys(parts)) {
            const defines = { IS_TACET: true };
            const uniforms = { subsurfaceColor: { value: [1, 1, 1] }, skinSubsurfaceColor: { value: [1, 1, 1] } };
            assert.doesNotThrow(() => applyMaterialRules(model, model, label, defines, uniforms), `${model}/${label}`);
        }
    }
    const defines = { IS_TACET: true };
    const uniforms = { useUv4: { value: true } };
    applyMaterialRules("Iuno", "Iuno", "Tacet", defines, uniforms);
    assert.equal(defines.IS_TACET, undefined);
    assert.equal(uniforms.metallicBrightness.value, 1.4);
});
