// Side-by-side parity check: WebGL viewer (reference) vs WebGPU workbench.
//
//   npm run build && npm run compare [-- Denia Iuno]
//
// Both pages are opened with ?capture, which freezes animation on the first frame, fixes the
// light angle and palette, and uses the same camera. Results go to test-results/compare/:
// one PNG per profile (WebGL | WebGPU | difference) plus report.json and report.md.
//
// Environment: TEST_URL (use a running server), browser selection as in tests/launch.mjs, COMPARE_SIZE (default 900), COMPARE_ANGLE (default 22),
// COMPARE_PALETTE (default 1), COMPARE_GLOW=0, COMPARE_MAX_DIFF and COMPARE_MIN_IOU.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { launch } from "./launch.mjs";
import { preview } from "vite";
import { createCatalog } from "../scripts/catalog.mjs";
import { checkFrame, selectProfiles } from "./parity.mjs";

const dir = "test-results/compare";
await mkdir(dir, { recursive: true });
const size = Number(process.env.COMPARE_SIZE ?? 900);
const options = {
    angle: Number(process.env.COMPARE_ANGLE ?? 22), palette: Number(process.env.COMPARE_PALETTE ?? 1),
    glow: process.env.COMPARE_GLOW !== "0",
};
const models = createCatalog().models;
const ids = selectProfiles(Object.keys(models), process.argv.slice(2));
const maxDiff = Number(process.env.COMPARE_MAX_DIFF ?? 255);
const minIoU = Number(process.env.COMPARE_MIN_IOU ?? 0);
if (!(maxDiff >= 0 && maxDiff <= 255 && minIoU >= 0 && minIoU <= 1))
    throw new Error("Invalid COMPARE_MAX_DIFF or COMPARE_MIN_IOU");

const server = process.env.TEST_URL ? null : await preview({
    logLevel: "error", preview: { host: "127.0.0.1", port: 0, open: false },
});
const base = new URL(process.env.TEST_URL ?? `http://127.0.0.1:${server.httpServer.address().port}/`);
const browser = await launch();

async function grab(url, ready) {
    const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
    page.setDefaultTimeout(240_000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("console", m => { if (m.type() === "error") errors.push(m.text().slice(0, 300)); });
    try {
        await page.goto(url.href, { waitUntil: "domcontentloaded" });
        await page.waitForFunction(ready);
        const error = await page.getAttribute("body", "data-error");
        if (error) throw new Error(`WebGPU unavailable: ${error}`);
        if (errors.length) throw new Error(errors.join("\n"));
        await page.waitForFunction(() => typeof window.__capture === "function");
        const png = await page.evaluate(o => window.__capture(o), options);
        if (errors.length) throw new Error(errors.join("\n"));
        return png;
    } finally {
        await page.close();
    }
}

// Runs in a blank page: decode both captures, compute metrics, compose the report image.
async function analyse(page, a, b) {
    return page.evaluate(async ([a, b]) => {
        const load = async url => createImageBitmap(await (await fetch(url)).blob());
        const [ia, ib] = await Promise.all([load(a), load(b)]);
        if (ia.width !== ib.width || ia.height !== ib.height) throw new Error("Capture dimensions differ");
        const w = ia.width, h = ia.height;
        const read = img => {
            const ctx = new OffscreenCanvas(w, h).getContext("2d");
            ctx.drawImage(img, 0, 0, w, h);
            return ctx.getImageData(0, 0, w, h).data;
        };
        // Composite both over black: the WebGL canvas is opaque where bloom spills onto its black
        // page, while the WebGPU workbench keeps the glow in alpha over a transparent canvas.
        const flatten = p => {
            for (let i = 0; i < p.length; i += 4) {
                const a = p[i + 3] / 255;
                p[i] *= a; p[i + 1] *= a; p[i + 2] *= a;
                p[i + 3] = p[i] + p[i + 1] + p[i + 2] > 45 ? 255 : 0;
            }
            return p;
        };
        const pa = flatten(read(ia)), pb = flatten(read(ib));
        const out = new OffscreenCanvas(w * 3, h);
        const ctx = out.getContext("2d");
        ctx.fillStyle = "#202024";
        ctx.fillRect(0, 0, w * 3, h);
        const diff = ctx.createImageData(w, h);
        let union = 0, inter = 0, onlyA = 0, onlyB = 0, sum = 0, big = 0, la = 0, lb = 0, n = 0;
        const lum = (p, i) => 0.2126 * p[i] + 0.7152 * p[i + 1] + 0.0722 * p[i + 2];
        for (let i = 0; i < pa.length; i += 4) {
            const ca = pa[i + 3] > 127, cb = pb[i + 3] > 127;
            if (ca || cb) union++;
            if (ca && cb) {
                inter++;
                const d = (Math.abs(pa[i] - pb[i]) + Math.abs(pa[i + 1] - pb[i + 1]) + Math.abs(pa[i + 2] - pb[i + 2])) / 3;
                sum += d;
                if (d > 24) big++;
                la += lum(pa, i);
                lb += lum(pb, i);
                n++;
                // Red: WebGPU brighter, cyan: WebGL brighter.
                const s = lum(pb, i) - lum(pa, i);
                const v = Math.min(255, d * 4);
                diff.data.set(s >= 0 ? [v, v * 0.25, v * 0.25, 255] : [v * 0.25, v, v, 255], i);
            } else if (ca || cb) {
                if (ca) onlyA++; else onlyB++;
                diff.data.set(ca ? [255, 255, 0, 255] : [255, 0, 255, 255], i);
            }
        }
        ctx.putImageData(new ImageData(pa.map((x, i) => i % 4 === 3 ? 255 : x), w, h), 0, 0);
        ctx.putImageData(new ImageData(pb.map((x, i) => i % 4 === 3 ? 255 : x), w, h), w, 0);
        ctx.putImageData(diff, w * 2, 0);
        ctx.fillStyle = "#fff";
        ctx.font = "20px sans-serif";
        ["WebGL (reference)", "WebGPU", "difference ×4"].forEach((t, i) => ctx.fillText(t, i * w + 16, 32));
        const blob = await out.convertToBlob({ type: "image/png" });
        const bytes = new Uint8Array(await blob.arrayBuffer());
        let binary = "";
        for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        return {
            image: btoa(binary),
            metrics: {
                overlap: inter / (w * h),
                iou: inter / Math.max(1, union), onlyWebGL: onlyA / Math.max(1, union), onlyWebGPU: onlyB / Math.max(1, union),
                meanDiff: sum / Math.max(1, n), over24: big / Math.max(1, n),
                lumWebGL: la / Math.max(1, n), lumWebGPU: lb / Math.max(1, n),
            },
        };
    }, [a, b]);
}

const report = { size, ...options, maxDiff, minIoU, date: new Date().toISOString(), profiles: {} };
let failed = false;
try {
    const scratch = await browser.newPage();
    await scratch.goto(base.href + "assets/loading.svg");
    for (const id of ids) {
        const webgl = new URL(`?char=${id}&capture`, base);
        const webgpu = new URL(`gpu/?char=${id}&capture`, base);
        let a, b;
        try {
            a = await grab(webgl, () => document.querySelector("#loading-screen.done-loading"));
            b = await grab(webgpu, () => document.body.dataset.ready || document.body.dataset.error);
        } catch (error) {
            console.error(`${id.padEnd(12)} ${a ? "WebGPU" : "WebGL"} capture failed: ${error.message.split("\n")[0]}`);
            report.profiles[id] = { error: error.message.split("\n")[0] };
            failed = true;
            continue;
        }
        const { image, metrics } = await analyse(scratch, a, b);
        await writeFile(join(dir, id + ".png"), Buffer.from(image, "base64"));
        report.profiles[id] = metrics;
        const f = x => x.toFixed(3);
        console.log(`${id.padEnd(12)} IoU ${f(metrics.iou)}  mean Δ ${metrics.meanDiff.toFixed(2)}  ` +
            `>24 ${(metrics.over24 * 100).toFixed(1)}%  luminance ${metrics.lumWebGL.toFixed(1)} → ${metrics.lumWebGPU.toFixed(1)}`);
        const issue = checkFrame(metrics, maxDiff, minIoU);
        if (issue) {
            failed = true;
            metrics.issue = issue;
            console.error(`${id}: ${issue}`);
        }
    }
} finally {
    await browser.close();
    await server?.close();
}

const rows = Object.entries(report.profiles).map(([id, m]) => m.error ? `| ${id} | failed: ${m.error} | | | | |` :
    `| ${id} | ${m.iou.toFixed(3)} | ${m.meanDiff.toFixed(2)} | ${(m.over24 * 100).toFixed(1)}% | ${m.lumWebGL.toFixed(1)} | ${m.lumWebGPU.toFixed(1)} |`);
await writeFile(join(dir, "report.json"), JSON.stringify(report, null, 2));
await writeFile(join(dir, "report.md"), [
    `Parity report · ${report.date} · ${size}px · light ${options.angle}° · palette ${options.palette}`, "",
    "| Profile | Silhouette IoU | Mean Δ (0–255) | Pixels Δ>24 | Luminance WebGL | Luminance WebGPU |",
    "|---|---|---|---|---|---|", ...rows, "",
].join("\n"));
if (failed) {
    console.error("Parity check failed. See test-results/compare/report.json");
    process.exitCode = 1;
}
