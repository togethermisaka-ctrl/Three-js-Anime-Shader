import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { launch } from "./launch.mjs";
import { preview } from "vite";
import { createCatalog } from "../scripts/catalog.mjs";

// Exercise the built site in an installed browser, with its normal GPU policy.
const dir = "test-results";
await mkdir(dir, { recursive: true });
const server = process.env.TEST_URL ? null : await preview({
    logLevel: "error", preview: { host: "127.0.0.1", port: 0, open: false },
});
const base = new URL(process.env.TEST_URL ?? `http://127.0.0.1:${server.httpServer.address().port}/`);
const gpu = new URL("gpu/", base);
const models = createCatalog().models;
const errors = [];
let browser, page;

function watch(p) {
    p.setDefaultTimeout(30_000);
    p.on("pageerror", error => errors.push(error.message));
    p.on("console", msg => {
        const text = msg.text();
        if (msg.type() === "error" || /GPUValidationError|invalid shader|uncaptured error|WebGPU.*error|Vertex attribute "normal" not found/i.test(text))
            errors.push(text.slice(0, 800));
    });
    p.on("response", r => {
        if (r.status() >= 400) errors.push(`HTTP ${r.status()} ${r.url()}`);
    });
    return p;
}

async function ready(id) {
    await page.waitForFunction(id => document.body.dataset.error ||
        (document.body.dataset.ready && document.body.dataset.profile === id), id);
    const state = await page.locator("body").getAttribute("data-error");
    assert.equal(state, null, `${id} failed: ${errors.join("\n")}`);
    assert.equal(await page.locator("#character-title").textContent(), models[id].character);
    assert.equal(await page.locator("#outfit").inputValue(), id);
    const link = await page.locator("#legacy").getAttribute("href");
    assert.equal(new URL(link).searchParams.get("char"), id);
    assert.deepEqual(errors, []);
}

// Decode the downloaded pixels, not the CSS background behind the canvas.
async function inspect(bytes) {
    return page.evaluate(async data => {
        const blob = await (await fetch("data:image/png;base64," + data)).blob();
        const bitmap = await createImageBitmap(blob);
        const { width: w, height: h } = bitmap;
        const ctx = new OffscreenCanvas(w, h).getContext("2d");
        ctx.drawImage(bitmap, 0, 0);
        bitmap.close();
        const pixels = ctx.getImageData(0, 0, w, h).data;
        let empty = 0, solid = 0, dark = 0, sum = 0, color = 0, blue = 0, clipped = 0;
        for (let i = 0; i < pixels.length; i += 4) {
            const [r, g, b, a] = [pixels[i], pixels[i + 1], pixels[i + 2], pixels[i + 3]];
            if (a === 0) empty++;
            if (a < 245) continue;
            if ((i / 4) % w === 0 || (i / 4) % w === w - 1) clipped++;
            solid++;
            sum += (r + g + b) / 3;
            color += Math.max(r, g, b) - Math.min(r, g, b);
            blue += b - r;
            if (r + g + b < 30) dark++;
        }
        function patch(cx, cy, rw, rh) {
            const x = Math.round(w / 2 + h * cx), y = Math.round(h * cy);
            const region = ctx.getImageData(x, y, Math.round(h * rw), Math.round(h * rh)).data;
            let lit = 0, iris = 0;
            for (let i = 0; i < region.length; i += 4) {
                const r = region[i], g = region[i + 1], b = region[i + 2];
                if (region[i + 3] > 240 && r + g + b > 150) lit++;
                if (b > 100 && b > r + 24 && b > g + 10) iris++;
            }
            return { lit: lit * 4 / region.length, iris: iris * 4 / region.length };
        }
        return {
            w, h, clipped, empty: empty / (w * h), solid: solid / (w * h), dark: dark / solid,
            brightness: sum / solid, chroma: color / solid, blue: blue / solid,
            left: patch(-0.068, 0.333, 0.043, 0.035), right: patch(0.025, 0.333, 0.043, 0.035),
            clothing: patch(-0.115, 0.625, 0.23, 0.18),
        };
    }, bytes.toString("base64"));
}

async function download(id, mode = "shaded", name = id + "-" + mode) {
    const event = page.waitForEvent("download", { timeout: 120_000 }); // slow software GPUs
    await page.click("#save");
    const file = await event;
    assert.equal(file.suggestedFilename(), id + "-" + mode + ".png");
    const path = join(dir, name + ".png");
    await file.saveAs(path);
    const stats = await inspect(await readFile(path));
    assert.ok(stats.solid > 0.04 && stats.empty > 0.05 && stats.dark < 0.45,
        `${name} failed coverage or brightness: ${JSON.stringify(stats)}`);
    return stats;
}

async function setSlider(id, value) {
    await page.locator("#" + id).evaluate((input, x) => {
        input.value = String(x);
        input.dispatchEvent(new Event("input", { bubbles: true }));
    }, value);
}

async function screenshot(name) {
    await page.screenshot({ path: join(dir, name + ".png") });
}

async function assertLayout() {
    assert.equal(await page.evaluate(() => {
        const panel = document.querySelector("#inspector");
        const stage = document.querySelector("#stage");
        return document.documentElement.scrollWidth <= innerWidth && panel.scrollWidth <= panel.clientWidth &&
            stage.clientWidth > 150 && stage.clientHeight > 140;
    }), true);
}

async function testStudio() {
    page = watch(await browser.newPage({
        viewport: { width: 1440, height: 900 }, reducedMotion: "no-preference",
    }));
    // Measure what Three actually submits to WebGPU, including generated wrappers.
    await page.addInitScript(() => {
        if (!globalThis.GPUDevice) return;
        const create = GPUDevice.prototype.createShaderModule;
        window.shaderStats = [];
        GPUDevice.prototype.createShaderModule = function (descriptor) {
            const code = descriptor.code;
            const names = [...code.matchAll(/\bfn\s+(_vgsl_\w+)/g)].map(m => m[1]);
            window.shaderStats.push({ label: descriptor.label, length: code.length, names });
            return create.call(this, descriptor);
        };
    });
    await page.goto(gpu.href, { waitUntil: "domcontentloaded" });
    await ready("Denia");
    const stats = await page.evaluate(() => window.shaderStats);
    const includes = stats.filter(s => s.names.length);
    assert.ok(includes.some(s => s.names.some(n => n.endsWith("__eyeCoords"))));
    assert.ok(includes.some(s => s.names.some(n => n.endsWith("__gaussianBlur"))));
    for (const { label, names } of includes) {
        assert.equal(names.length, new Set(names).size, `${label}: duplicate WGSL declaration`);
        if (names.some(n => n.endsWith("__outlinePosition"))) {
            assert.ok(names.every(n => n.startsWith("_vgsl_outline__")), `${label}: unexpected vertex dependencies`);
        }
        if (names.some(n => n.startsWith("_vgsl_bloom__"))) {
            assert.ok(names.every(n => n.startsWith("_vgsl_bloom__")), `${label}: unrelated shading in bloom`);
        }
    }
    console.log(`Denia WGSL · ${stats.length} modules · ${stats.reduce((sum, s) => sum + s.length, 0)} characters`);
    const adapter = await page.evaluate(async () => {
        const a = await navigator.gpu.requestAdapter();
        return [a.info?.vendor, a.info?.architecture, a.info?.isFallbackAdapter];
    });
    console.log("WebGPU adapter", adapter);
    await assertLayout();
    await page.waitForFunction(() => /[1-9]\d* FPS/.test(document.querySelector("#fps").textContent));
    await screenshot("desktop");
    await page.click("#play");
    assert.equal(await page.locator("#play").getAttribute("title"), "播放");
    const first = await download("Denia");
    console.log("Denia image", first);
    assert.ok(first.left.iris > 0.025 && first.right.iris > 0.025, "Iris detail is missing");
    assert.ok(first.clothing.lit > 0.65, "Clothing is black");
    for (const [i, mode] of ["base", "normals", "depth"].entries()) {
        await page.selectOption("#view", String(i + 1));
        const s = await download("Denia", mode);
        if (mode === "base") assert.ok(s.chroma > 10);
        if (mode === "normals") assert.ok(s.blue > 25);
        if (mode === "depth") assert.ok(s.chroma < 1);
    }
    await page.selectOption("#view", "0");
    await page.click("#in");
    const close = await download("Denia", "shaded", "zoom");
    assert.ok(close.solid > first.solid * 1.07);
    await page.click("#fit");
    await page.click("[data-bg=grid]");
    assert.equal(await page.locator("#viewport").getAttribute("data-background"), "grid");
    await setSlider("exposure", 0.13);
    const dim = await download("Denia", "shaded", "low-exposure");
    assert.ok(dim.brightness < first.brightness - 12, "Exposure did not change pixels");
    await page.check("#rotating");
    await page.waitForFunction(() => Number(document.querySelector("#angle").value) > 22);
    await setSlider("angle", 300);
    assert.equal(await page.isChecked("#rotating"), false);
    for (const key of ["saturation", "outline", "glow", "rim"]) await setSlider(key, 0);
    for (const key of ["overlay", "shadows"]) await page.uncheck("#" + key);
    await page.click("[data-palette='3']");
    await page.click("#reset");
    assert.equal(await page.inputValue("#exposure"), "0.5");
    assert.equal(await page.isChecked("#shadows"), true);
    assert.equal(await page.isChecked("#overlay"), true);
    assert.equal(await page.locator("[data-palette='1']").getAttribute("aria-pressed"), "true");
    await page.click("[data-bg=mist]");
    await page.click("#play");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(() => document.querySelector("#stage").width === 390);
    await assertLayout();
    await screenshot("mobile");
    await page.setViewportSize({ width: 844, height: 390 });
    await assertLayout();
    await screenshot("landscape");
    await page.setViewportSize({ width: 1200, height: 760 });
    let selected = "Denia";
    for (const id of Object.keys(models).filter(id => id !== "Denia")) {
        if (models[id].character !== selected) {
            selected = models[id].character;
            await page.click(`[data-profile="${selected}"]`);
            await ready(selected);
        }
        if (id !== selected) await page.selectOption("#outfit", id);
        await ready(id);
        const s = await download(id);
        console.log(`${id} · ${Math.round(s.solid * 100)}% opaque · luminance ${s.brightness.toFixed(1)}`);
    }
    // Superseded requests must not replace the newest profile.
    await page.evaluate(() => {
        for (const key of ["Denia", "Iuno", "Augusta", "Denia"]) {
            document.querySelector(`[data-profile="${key}"]`).click();
        }
    });
    await ready("Denia");
    await page.waitForLoadState("networkidle");
    await ready("Denia");
    await page.close();
}

// A horizontal, wide triangle. Valid glTF geometry does not require a NORMAL accessor.
function flatModel() {
    const data = Buffer.from(new Float32Array([-1,0,-0.4, 0,0,0.4, 1,0,-0.4]).buffer);
    const gltf = {
        asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
        meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
        materials: [{ doubleSided: true, pbrMetallicRoughness: { baseColorFactor: [0.65, 0.4, 0.2, 1] } }],
        buffers: [{ byteLength: data.length, uri: "data:application/octet-stream;base64," + data.toString("base64") }],
        bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: data.length }],
        accessors: [{ bufferView: 0, type: "VEC3", componentType: 5126, count: 3,
            min: [-1,0,-0.4], max: [1,0,0.4] }],
    };
    return { name: "wide.gltf", mimeType: "model/gltf+json", buffer: Buffer.from(JSON.stringify(gltf)) };
}

async function testGeneric() {
    page = watch(await browser.newPage({ viewport: { width: 1200, height: 760 } }));
    await page.goto(new URL("?model=../assets/samples/toon-sample.glb", gpu).href, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.dataset.error || document.body.dataset.ready);
    assert.equal(await page.locator("body").getAttribute("data-error"), null, errors.join("\n"));
    assert.equal(await page.locator("#character-title").textContent(), "toon-sample");
    assert.equal(await page.isDisabled("#outfit"), true);
    const s = await download("custom", "shaded", "generic-url");
    assert.ok(s.chroma > 20, "Generic materials lost their colours");
    // A model URL must not override a character chosen later.
    await page.click('[data-profile="Iuno"]');
    await ready("Iuno");
    assert.equal(new URL(page.url()).searchParams.has("model"), false);
    await page.reload({ waitUntil: "domcontentloaded" });
    await ready("Iuno");
    await page.setInputFiles("#file", "assets/samples/toon-sample.glb");
    await page.waitForFunction(() => document.body.dataset.ready && document.body.dataset.profile === "custom-1");
    await download("custom-1", "shaded", "generic-file");
    assert.equal(new URL(page.url()).searchParams.has("char"), false);
    await page.setInputFiles("#file", flatModel());
    await page.waitForFunction(() => document.body.dataset.ready && document.body.dataset.profile === "custom-2");
    const flat = await download("custom-2", "shaded", "generic-plane");
    assert.equal(flat.clipped, 0, "Wide model was cropped");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(() => document.querySelector("#stage").width === 390);
    const narrow = await download("custom-2", "shaded", "generic-plane-narrow");
    assert.equal(narrow.clipped, 0, "Portrait viewport cropped the model");
    await page.click('[data-profile="Denia"]');
    await ready("Denia");
    assert.deepEqual(errors, []);
    await page.close();
    console.log(`Generic glTF rendered · ${Math.round(s.solid * 100)}% opaque · chroma ${s.chroma.toFixed(1)}`);
}

async function testFallback() {
    page = watch(await browser.newPage({ viewport: { width: 1280, height: 800 } }));
    await page.addInitScript(() => Object.defineProperty(navigator, "gpu", { value: undefined }));
    let heavyRequests = 0;
    page.on("request", r => {
        if (/\/renderer-.*\.js|\/renderer.ts|\/gpu\/.*\.glb/.test(r.url())) heavyRequests++;
    });
    await page.goto(gpu.href + "?char=galbrena-2");
    await page.waitForSelector('body[data-error="unsupported"] #fallback');
    assert.equal(heavyRequests, 0, "Unsupported browsers should not load the GPU bundle");
    await screenshot("unsupported");
    await page.click("#fallback");
    await page.waitForSelector("#loading-screen.done-loading", { state: "attached" });
    assert.equal(await page.inputValue("#switch-outfit .galbrena"), "Galbrena-2");
    const link = await page.locator("#open-webgpu").getAttribute("href");
    assert.equal(new URL(link, base).searchParams.get("char"), "Galbrena-2");
    await page.close();
    console.log("Fallback preserved the selected outfit");
}

async function testLegacy() {
    page = watch(await browser.newPage({ viewport: { width: 1280, height: 800 } }));
    let regenerated = false;
    page.on("console", message => { if (message.text().includes("Regenerating with MikkTSpace")) regenerated = true; });
    await page.route(/\/tangents\/Denia\.bin/, r => r.fulfill({ status: 204 }));
    await page.goto(base.href, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#loading-screen.done-loading", { state: "attached" });
    assert.ok(regenerated);
    await page.mouse.click(640, 400);
    await page.waitForSelector("#tap-me.tapped", { state: "attached" });
    await page.waitForFunction(() => parseFloat(getComputedStyle(document.getElementById("tap-me")).opacity) < 0.02 ||
        getComputedStyle(document.getElementById("tap-me")).display === "none");
    const shot = await page.screenshot({ path: join(dir, "webgl-204.png") });
    const stats = await inspect(shot);
    assert.ok(stats.clothing.lit > 0.6, "WebGL clothing is black");
    await page.close();
    console.log("WebGL rendered after HTTP 204");
}

try {
    browser = await launch();
    await testStudio();
    await testGeneric();
    await testFallback();
    await testLegacy();
    assert.deepEqual(errors, []);
    console.log("Browser checks passed.");
} catch (e) {
    if (page && !page.isClosed()) await screenshot("failure").catch(() => {});
    if (errors.length) console.error(errors.slice(0, 6));
    throw e;
} finally {
    await browser?.close();
    await server?.close();
}
