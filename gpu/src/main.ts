import { asset, catalog, initialProfile, names } from "./catalog";
import { icon, initIcons } from "./icons";
import { defaults, type Settings } from "./settings";
import type { Studio } from "./renderer";
import type { ModelSource } from "./generic";

const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const all = (selector: string) => document.querySelectorAll<HTMLButtonElement>(selector);
const stage = get<HTMLCanvasElement>("stage");
const viewport = get("viewport");
const loading = get("loading");
const status = get("status");
const inspector = get("inspector");
const save = get<HTMLButtonElement>("save");
const outfit = get<HTMLSelectElement>("outfit");
const view = get<HTMLSelectElement>("view");
const switches = ["rotating", "overlay", "shadows"] as const;
const params = new URLSearchParams(location.search);
// ?capture shows only the canvas with the WebGL framing, for tests/compare.mjs.
const capture = params.has("capture");
if (capture) document.body.dataset.capture = "";
let current = initialProfile(params);
let studio: Studio;
let fatal = false;
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
const start: Settings = { ...defaults, playing: !reduced };

function legacyLink() {
    const url = new URL("../", location.href);
    url.searchParams.set("char", current);
    for (const link of ["legacy", "fallback"]) get<HTMLAnchorElement>(link).href = url.href;
}

function fail(error: unknown) {
    if (fatal) return;
    fatal = true;
    const supported = !!navigator.gpu;
    if (supported) console.error("WebGPU", error);
    document.body.dataset.error = supported ? "renderer" : "unsupported";
    delete document.body.dataset.ready;
    get("backend").lastChild!.textContent = "WebGPU 离线";
    loading.hidden = false;
    save.disabled = true;
    inspector.inert = true;
    status.textContent = supported ? "WebGPU 画面不可用" : "浏览器未开启 WebGPU";
    get("reason").textContent = supported ? "请检查硬件加速和模型资源，或切换到原版渲染器。" :
        "请使用支持 WebGPU 的浏览器，通过 localhost 或 HTTPS 访问。";
    get("reason").hidden = get("fallback").hidden = false;
    queueMicrotask(() => studio?.dispose());
}

function pressed(selector: string, attr: string, value: string) {
    for (const btn of all(selector)) btn.setAttribute("aria-pressed", String(btn.dataset[attr] === value));
}

function showProfile() {
    const profile = catalog.models[current];
    get("character-title").textContent = profile.character;
    pressed("[data-profile]", "profile", profile.character);
    const keys = Object.keys(catalog.models).filter(key => catalog.models[key].character === profile.character);
    outfit.replaceChildren(...keys.map(key => new Option(names[key] ?? "默认装束", key)));
    outfit.value = current;
    outfit.disabled = keys.length === 1;
    legacyLink();
}

function showCustom(name: string) {
    get("character-title").textContent = name;
    pressed("[data-profile]", "profile", "");
    outfit.replaceChildren(new Option("自定义模型", ""));
    outfit.disabled = true;
}

async function load(id: string, model?: { source: ModelSource; name: string }) {
    if (fatal) return;
    current = id;
    if (model) showCustom(model.name); else showProfile();
    save.disabled = true;
    delete document.body.dataset.ready;
    loading.hidden = false;
    status.textContent = "正在加载 " + (model?.name ?? catalog.models[current].character);
    try {
        const info = await (model ? studio.loadModel(model.source, model.name) : studio.load(id));
        if (fatal || !info || current !== id) return;
        get("counts").textContent = `${info.triangles.toLocaleString("en-US")} 三角面　·　${info.materials} 材质`;
        loading.hidden = true;
        save.disabled = false;
        document.body.dataset.profile = id;
        document.body.dataset.ready = "true";
        const url = new URL(location.href);
        // Only one source can be active. A stale ?model= wins over ?char= on reload.
        const hadProfile = url.searchParams.has("char") || url.searchParams.has("character");
        url.searchParams.delete("character");
        if (model) {
            url.searchParams.delete("char");
            if (typeof model.source === "string") url.searchParams.set("model", model.source);
            else url.searchParams.delete("model");
        } else {
            url.searchParams.delete("model");
            if (hadProfile || id !== "Denia") url.searchParams.set("char", id);
        }
        if (url.href !== location.href) history.replaceState(null, "", url);
        document.title = `${model?.name ?? catalog.models[id].character} · Anime Shader`;
    } catch (e) {
        if (id !== current || (e instanceof DOMException && e.name === "AbortError")) return;
        // A bad user file should not take the studio down: report it and return to a profile.
        if (model) {
            console.warn("Model import failed", e);
            status.textContent = "模型导入失败 · " + (e instanceof Error ? e.message : String(e));
            setTimeout(() => { if (current === id) void load("Denia"); }, 2500);
        } else fail(e);
    }
}

let imports = 0;
function importModel(source: ModelSource, name: string) {
    void load(`custom-${++imports}`, { source, name: name.replace(/\.(glb|gltf)$/i, "") || "模型" });
}

function setupImport() {
    const input = get<HTMLInputElement>("file");
    get("import").onclick = () => input.click();
    get("sample").onclick = () => importModel("../assets/samples/toon-sample.glb", "toon-sample");
    input.onchange = () => {
        const file = input.files?.[0];
        input.value = "";
        if (file) importModel(file, file.name);
    };
    viewport.ondragover = e => {
        if (!e.dataTransfer?.types.includes("Files")) return;
        e.preventDefault();
        viewport.dataset.dropping = "";
    };
    viewport.ondragleave = () => delete viewport.dataset.dropping;
    viewport.ondrop = e => {
        e.preventDefault();
        delete viewport.dataset.dropping;
        const file = e.dataTransfer?.files[0];
        if (file && /\.(glb|gltf)$/i.test(file.name)) importModel(file, file.name);
    };
}

type Slider = "angle" | "exposure" | "saturation" | "outline" | "rim" | "glow";
const sliders: [Slider, string, number, number, number][] = [
    ["angle", "光源角度", 0, 360, 1], ["exposure", "曝光", 0.1, 1.3, 0.01],
    ["saturation", "饱和度", 0, 2, 0.01], ["outline", "描边宽度", 0, 3, 0.01],
    ["rim", "边缘光", 0, 1.5, 0.01], ["glow", "泛光", 0, 1, 0.01],
];
function paintSlider(key: Slider, value: number) {
    const control = get<HTMLInputElement>(key);
    control.valueAsNumber = value;
    const position = (value - Number(control.min)) / (Number(control.max) - Number(control.min));
    control.style.setProperty("--amount", 100 * position + "%");
    get(key + "-value").textContent = key === "angle" ? Math.round(value) + "°" : value.toFixed(2);
}

function playback() {
    const playing = studio.settings.playing;
    const button = get("play");
    icon(button, playing ? "pause" : "play");
    button.title = playing ? "暂停播放" : "播放";
    button.setAttribute("aria-label", button.title);
}

function displaySettings() {
    const s = studio.settings;
    for (const [key] of sliders) paintSlider(key, s[key]);
    for (const key of switches) get<HTMLInputElement>(key).checked = s[key];
    pressed("[data-palette]", "palette", String(s.palette));
    view.value = String(s.mode);
    playback();
    studio.sync();
}

function setupPanel() {
    for (const [key, label, min, max, step] of sliders) {
        const row = document.createElement("label");
        row.htmlFor = key;
        row.innerHTML = `${label}<input id="${key}" type="range" min="${min}" max="${max}" step="${step}" aria-label="${label}">
            <output id="${key}-value" for="${key}"></output>`;
        get(key === "angle" || key === "exposure" ? "light-sliders" : "effect-sliders").append(row);
        const control = get<HTMLInputElement>(key);
        control.oninput = () => {
            studio.settings[key] = control.valueAsNumber;
            if (key === "angle") studio.settings.rotating = get<HTMLInputElement>("rotating").checked = false;
            paintSlider(key, control.valueAsNumber);
            studio.sync();
        };
        paintSlider(key, start[key]);
    }
    for (const btn of all("[data-palette]")) btn.onclick = () => {
        studio.settings.palette = Number(btn.dataset.palette);
        pressed("[data-palette]", "palette", btn.dataset.palette!);
        studio.sync();
    };
    for (const key of switches) {
        const box = get<HTMLInputElement>(key);
        box.onchange = () => {
            studio.settings[key] = box.checked;
            studio.sync();
        };
    }
    const characters = new Set(Object.values(catalog.models).map(model => model.character));
    for (const id of ["Denia", ...[...characters].filter(id => id !== "Denia").sort()]) {
        const btn = document.createElement("button");
        const img = new Image();
        img.src = asset(`icons/${id}-Wuthering-Waves.png`);
        img.alt = "";
        btn.title = id;
        btn.dataset.profile = id;
        btn.setAttribute("aria-label", id);
        btn.onclick = () => { if (id !== catalog.models[current]?.character) void load(id); };
        btn.append(img);
        get("characters").append(btn);
    }
    outfit.onchange = () => void load(outfit.value);
    get("reset").onclick = () => {
        Object.assign(studio.settings, start);
        displaySettings();
    };
}

function setupViewport() {
    const s = studio.settings;
    view.onchange = () => {
        s.mode = Number(view.value);
        studio.sync();
    };
    get("play").onclick = () => {
        s.playing = !s.playing;
        studio.sync();
        playback();
    };
    get("in").onclick = () => studio.zoom(0.85);
    get("out").onclick = () => studio.zoom(1 / 0.85);
    get("fit").onclick = () => studio.resetCamera();
    stage.ondblclick = () => studio.resetCamera();
    stage.onkeydown = e => {
        if (e.key === " ") { e.preventDefault(); get("play").click(); }
        if (e.key === "0") studio.resetCamera();
        if (e.key === "+" || e.key === "=") studio.zoom(0.85);
        if (e.key === "-") studio.zoom(1 / 0.85);
    };
    const full = get("full");
    if (!document.fullscreenEnabled) full.hidden = true;
    full.onclick = () => document.fullscreenElement ? document.exitFullscreen() : viewport.requestFullscreen();
    document.onfullscreenchange = () => {
        icon(full, document.fullscreenElement ? "shrink" : "expand");
        full.title = document.fullscreenElement ? "退出全屏" : "全屏查看";
        full.setAttribute("aria-label", full.title);
    };
    for (const btn of all("[data-bg]")) btn.onclick = () => {
        viewport.dataset.background = btn.dataset.bg;
        pressed("[data-bg]", "bg", btn.dataset.bg!);
    };
    studio.onAngle = angle => paintSlider("angle", angle);
    studio.onStats = fps => {
        get("fps").textContent = fps ? fps + " FPS" : "已暂停";
        get("fps").parentElement!.classList.toggle("live", fps > 0);
    };
    save.onclick = async () => {
        const link = document.createElement("a");
        const photo = await studio.snapshot();
        link.href = URL.createObjectURL(photo);
        link.download = `${current}-${["shaded", "base", "normals", "depth"][s.mode]}.png`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    };
}

async function startStudio() {
    initIcons();
    setupPanel();
    showProfile();
    inspector.inert = true;
    if (!navigator.gpu) throw new Error("WebGPU is not available");
    const { Studio } = await import("./renderer");
    studio = await Studio.create(stage, fail);
    if (capture) {
        studio.reference = true;
        (window as unknown as { __capture: Studio["capture"] }).__capture = options => studio.capture(options);
    }
    Object.assign(studio.settings, start);
    setupViewport();
    displaySettings();
    setupImport();
    // ?model=<url> opens a glTF/GLB file directly (same origin, or a server that allows CORS).
    const model = params.get("model");
    if (model) {
        let name = "model";
        try {
            name = decodeURIComponent(new URL(model, location.href).pathname.split("/").pop() || name);
        } catch { /* A malformed model URL is handled as an import error, not a GPU failure. */ }
        await load("custom", { source: model, name: name.replace(/\.(glb|gltf)$/i, "") || "model" });
    } else await load(current);
    if (!fatal) inspector.inert = false;
}
void startStudio().catch(fail);

if (import.meta.hot) import.meta.hot.dispose(() => studio?.dispose());
