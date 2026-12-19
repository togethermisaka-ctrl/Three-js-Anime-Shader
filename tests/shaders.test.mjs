import assert from "node:assert/strict";
import { access, cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { createServer } from "vite";
import { bindingSource, linkShaders, updateBindings } from "../scripts/shader-linker.mjs";
import { shaderUpdates } from "../vite.config.mjs";

async function fixture(t) {
    const parent = resolve(tmpdir());
    const root = await mkdtemp(join(parent, "anime-shaders-"));
    t.after(async () => {
        assert.equal(dirname(root), parent);
        await rm(root, { recursive: true, force: true, maxRetries: 3 });
    });
    await mkdir(join(root, "src"));
    await mkdir(join(root, "shaders/common"), { recursive: true });
    return root;
}

test("checked-in bindings reproduce from a different checkout path", async t => {
    const root = await fixture(t);
    await cp("gpu/shaders", join(root, "shaders"), { recursive: true });
    const expected = (await readFile("gpu/src/bindings.ts", "utf8")).replaceAll("\r\n", "\n");
    assert.equal(bindingSource(await linkShaders(join(root, "shaders"))), expected);
    await assert.rejects(updateBindings({ root, check: true }), /stale/);
    await updateBindings({ root });
    await updateBindings({ root, check: true });
});

test("unrelated passes stay isolated and shared declarations have one owner", async () => {
    const { groups } = await linkShaders();
    const named = name => groups.find(g => g.functionExports.some(f => f.name === name));
    const source = groups.map(g => g.wgsl).join("\n");
    const names = [...source.matchAll(/\bfn\s+(\w+)/g)].map(m => m[1]);
    assert.ok(names.length > 20);
    assert.equal(new Set(names).size, names.length);
    assert.equal(names.filter(n => n.endsWith("__smootherstep")).length, 1);
    assert.equal(named("body__scatter"), named("lighting__diffuseBand"));
    assert.notEqual(named("eyes__eyeOverlay"), named("face__faceShade"));
    assert.notEqual(named("bloom__gaussianBlur"), named("fx__glowColor"));
    assert.doesNotMatch(named("outline__outlinePosition").wgsl, /eyeCoords|grade|gaussianBlur/);
    assert.equal(named("lighting__chroma"), undefined, "a helper leaked into the public API");
    for (const { wgsl, functionExports } of groups) {
        const local = new Set([...wgsl.matchAll(/\bfn\s+(\w+)/g)].map(m => m[1]));
        for (const f of functionExports) assert.ok(local.has(f.resolvedName), f.name);
        for (const [, name] of wgsl.matchAll(/\b(_vgsl_\w+)\s*\(/g)) assert.ok(local.has(name), name);
    }
});

test("same-named exports keep their own implementations across nested imports", async t => {
    const root = join(await fixture(t), "shaders");
    await writeFile(join(root, "common/math.wgsl"), "export fn twice(x: f32) -> f32 { return x * 2.0; }");
    await writeFile(join(root, "common/lib.wgsl"), `import { twice } from "./math.wgsl";
        export fn lift(x: f32) -> f32 { return twice(x); }`);
    for (const [module, sign] of [["first", "+"], ["second", "-"]]) {
        await writeFile(join(root, module + ".wgsl"), `import { lift } from "./common/lib.wgsl";
            export fn shade(x: f32) -> f32 { return lift(x) ${sign} 1.0; }`);
    }
    const { groups } = await linkShaders(root);
    assert.equal(groups.length, 1);
    const [{ wgsl, functionExports }] = groups;
    assert.deepEqual(functionExports.map(f => f.name), ["first__shade", "second__shade"]);
    assert.notEqual(functionExports[0].resolvedName, functionExports[1].resolvedName);
    assert.equal(wgsl.match(/fn \w+__twice\b/g).length, 1);
});

test("module paths that normalize to the same identifier fail explicitly", async t => {
    const root = join(await fixture(t), "shaders");
    const helper = "export fn value(x: f32) -> f32 { return x; }";
    await writeFile(join(root, "common/math.wgsl"), helper);
    await writeFile(join(root, "common_math.wgsl"), helper);
    await writeFile(join(root, "entry.wgsl"), `import { value } from "./common/math.wgsl";
        export fn shade(x: f32) -> f32 { return value(x); }`);
    await assert.rejects(linkShaders(root), /module name collision/);
});

test("Vite regenerates bindings when a nested shader changes", async t => {
    const root = await fixture(t);
    const helper = join(root, "shaders/common/lib.wgsl");
    const target = join(root, "src/bindings.ts");
    const source = value => `export fn scale(x: f32) -> f32 { return x * ${value}.0; }`;
    await writeFile(helper, source(2));
    await writeFile(join(root, "shaders/main.wgsl"), `import { scale } from "./common/lib.wgsl";
        export fn curve(x: f32) -> f32 { return scale(x); }`);
    const server = await createServer({ root, configFile: false, plugins: [shaderUpdates(root)],
        server: { host: "127.0.0.1", port: 0 }, optimizeDeps: { noDiscovery: true }, logLevel: "error" });
    try {
        await server.listen();
        await access(target);
        const before = await readFile(target, "utf8");
        // listen() may resolve before the initial scan has reached subdirectories.
        const watched = () => server.watcher.getWatched()[dirname(helper)]?.includes("lib.wgsl");
        for (let i = 0; i < 100 && !watched(); i++) await delay(40);
        assert.ok(watched(), "Shader library is not being watched");
        await writeFile(helper, source(3));
        for (let i = 0; i < 100; i++) {
            await delay(50);
            const after = await readFile(target, "utf8");
            if (after && after !== before) {
                assert.match(after, /x\s*\*\s*3\.0/);
                return;
            }
        }
        assert.fail("Vite did not regenerate the shader bindings");
    } finally {
        await server.close();
    }
});
