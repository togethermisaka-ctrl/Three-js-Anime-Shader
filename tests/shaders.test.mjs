import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { promisify } from "node:util";

test("committed WGSL bindings match the shader sources", async () => {
    await promisify(execFile)(process.execPath, ["scripts/shaders.mjs", "--check"]);
});

test("the linked WGSL bundle declares every function once", async () => {
    const source = await readFile("gpu/src/bindings.ts", "utf8");
    const wgsl = JSON.parse(/const wgsl = (".*");/.exec(source)[1]);
    const names = [...wgsl.matchAll(/\bfn\s+(\w+)/g)].map(m => m[1]);
    assert.ok(names.length > 20);
    assert.equal(new Set(names).size, names.length);
    // Shared helpers (common/) are used by several entry modules but linked once.
    assert.equal(names.filter(n => n.endsWith("__smootherstep")).length, 1);
});
