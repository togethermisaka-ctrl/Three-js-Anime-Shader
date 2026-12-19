import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createCatalog } from "../scripts/catalog.mjs";
import { materialRules } from "../src/config/materials.js";

const { models } = createCatalog();
const find = (id, label) => models[id].materials.find(m => m.label === label);

test("character rules are data: no model ids are special-cased in the catalog builder", async () => {
    const source = await readFile(new URL("../scripts/catalog.mjs", import.meta.url), "utf8");
    for (const id of Object.keys(models)) assert.ok(!source.includes(`"${id}"`), `${id} is hard-coded`);
});

test("rules apply per part and texture-only skins inherit their model's rules", () => {
    assert.equal(find("Iuno", "Up").metallicBrightness, 1.4);
    assert.equal(find("Denia", "Up").greenCut, 0.55);
    assert.equal(find("Denia_3", "Cloth").greenCut, 0);
    for (const id of ["Galbrena", "Galbrena-2"]) {
        assert.equal(find(id, "Up").subsurface, undefined, id);
        assert.equal(find(id, "Tacet").uvSet, 0, id);
    }
    assert.ok(find("Galbrena", "Cloth").subsurface, "Only Up and Down drop subsurface colours");
    assert.equal(find("Augusta", "Tacet").uvSet, 4);
    assert.deepEqual(find("Shorekeeper", "Bangs").shadowGrade, [0.8, 1.4]);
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
