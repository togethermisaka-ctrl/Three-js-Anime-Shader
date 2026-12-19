import { LinearSRGBColorSpace, MathUtils, PerspectiveCamera, Scene, Vector2, WebGPUCoordinateSystem,
    WebGPURenderer, type RenderTarget } from "three/webgpu";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { init, type Gpu } from "vgpu";
import { catalog } from "./catalog";
import { loadCharacter, type Character, type Pass } from "./character";
import { loadGeneric, type ModelSource } from "./generic";
import { Targets } from "./targets";
import { postprocessing } from "./post";
import { createUniforms } from "./uniforms";
import { defaults } from "./settings";

export class Studio {
    private readonly scene = (() => {
        // Character.update() refreshes the model's world matrices once per frame. Without this,
        // every render() call (five passes) would traverse the skeleton again.
        const scene = new Scene();
        scene.matrixWorldAutoUpdate = false;
        return scene;
    })();
    private readonly camera = new PerspectiveCamera(catalog.fov, 1, 0.1, 1000);
    private readonly targets = new Targets();
    private readonly uniforms = createUniforms();
    private readonly post = postprocessing(this.targets, this.uniforms);
    private readonly renderer: WebGPURenderer;
    private readonly controls: OrbitControls;
    private readonly observer: ResizeObserver;
    private character?: Character;
    private request?: AbortController;
    private frame = 0;
    private previous = 0;
    private dirty = true;
    private disposed = false;
    readonly settings = { ...defaults };
    onAngle?: (angle: number) => void;
    onStats?: (fps: number) => void;

    /** Use the WebGL viewer's framing, for side-by-side parity captures. */
    reference = false;

    static async create(canvas: HTMLCanvasElement, onError: (error: unknown) => void) {
        // vgpu owns the single native device. Three keeps its scene graph and issues all passes on it.
        const gpu = await init({ label: "Anime Shader" });
        const studio = new Studio(canvas, gpu, onError);
        try {
            await studio.renderer.init();
            if (studio.renderer.coordinateSystem !== WebGPUCoordinateSystem) throw new Error("WebGPU 初始化失败");
            studio.resize();
            studio.observer.observe(canvas);
            return studio;
        } catch (error) {
            studio.dispose();
            throw error;
        }
    }

    private constructor(private canvas: HTMLCanvasElement, private gpu: Gpu, private onError: (e: unknown) => void) {
        this.renderer = new WebGPURenderer({ canvas, device: gpu.gpu, alpha: true });
        this.renderer.outputColorSpace = LinearSRGBColorSpace;
        this.renderer.setClearColor(0, 0);
        this.renderer.onDeviceLost = onError;
        this.renderer.onError = onError;
        gpu.onError(onError);
        this.controls = new OrbitControls(this.camera, canvas);
        this.controls.enableDamping = true;
        this.controls.dampingFactor = 0.12;
        this.controls.addEventListener("change", this.invalidate);
        this.observer = new ResizeObserver(this.resize);
    }

    private invalidate = () => { this.dirty = true; };

    private resize = () => {
        const { clientWidth: w, clientHeight: h } = this.canvas;
        if (!w || !h || this.disposed) return;
        this.camera.aspect = w / h;
        if (this.character?.fitZoom) {
            this.camera.zoom = this.controls.zoom0 = this.character.fitZoom(this.camera.aspect);
        }
        this.camera.updateProjectionMatrix();
        // Limit allocation on high-DPI monitors. The color pass also uses four-sample MSAA.
        this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2, Math.sqrt(3_000_000 / (w * h))));
        this.renderer.setSize(w, h, false);
        const size = this.renderer.getDrawingBufferSize(new Vector2());
        this.targets.resize(size.x, size.y);
        this.post.resize(size.x, size.y);
        this.invalidate();
    };

    /** Load a profile from the catalog. */
    load(id: string) {
        return this.show(signal => loadCharacter(catalog.models[id], this.targets, this.uniforms, signal));
    }

    /** Load any glTF/GLB model with the generic toon material adapter. */
    loadModel(source: ModelSource, name: string) {
        return this.show(signal => loadGeneric(source, name, this.targets, this.uniforms, signal));
    }

    private async show(create: (signal: AbortSignal) => Promise<Character>) {
        this.request?.abort();
        const next = this.request = new AbortController();
        const character = await create(next.signal);
        if (next.signal.aborted) { character.dispose(); return; }
        this.character?.dispose();
        this.character = character;
        this.scene.add(character.root);
        this.uniforms.time.value = 0;
        this.uniforms.distance.value = character.distance;
        this.uniforms.outlineBaseline.value = character.outlineBaseline;
        this.controls.minDistance = character.distance * 0.25;
        this.controls.maxDistance = character.distance * 5;
        this.controls.target.copy(character.target);
        this.camera.position.copy(this.reference ? character.referencePosition : character.cameraPosition);
        this.camera.zoom = character.fitZoom?.(this.camera.aspect) ?? 1;
        this.camera.updateProjectionMatrix();
        this.controls.update();
        this.controls.saveState();
        this.sync();
        this.draw(0);
        await this.gpu.gpu.queue.onSubmittedWorkDone();
        if (next.signal.aborted) return;
        this.previous = performance.now();
        if (!this.frame) this.frame = requestAnimationFrame(this.tick);
        return { triangles: character.triangles, clips: character.clips, materials: character.materialCount };
    }

    sync() {
        this.uniforms.sync(this.settings);
        this.invalidate();
    }

    resetCamera() { this.controls.reset(); this.invalidate(); }

    async snapshot() {
        this.draw(0);
        return new Promise<Blob>((resolve, reject) => {
            this.canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("无法导出画面")), "image/png");
        });
    }

    /** Render one deterministic frame (first animation frame, fixed effect time) and read it back. */
    async capture(options: { angle?: number; palette?: number; time?: number; glow?: boolean } = {}) {
        const c = this.character;
        if (!c) throw new Error("No character loaded");
        Object.assign(this.settings, { playing: false, rotating: false, angle: options.angle ?? this.settings.angle,
            palette: options.palette ?? this.settings.palette, glow: options.glow === false ? 0 : this.settings.glow });
        this.sync();
        c.reset();
        // Three recomputes bone matrices once per animation frame (nodeFrame.frameId), not per
        // render call. Wait for a new frame so skinning uses the reset pose, not the last tick's.
        for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame);
        this.draw(0);
        this.uniforms.time.value = options.time ?? 10;
        this.draw(0);
        return this.canvas.toDataURL("image/png");
    }

    zoom(factor: number) {
        this.camera.position.sub(this.controls.target).multiplyScalar(factor).add(this.controls.target);
        this.controls.update();
        this.invalidate();
    }

    private frames = 0;
    private statsStart = 0;
    // True while the GPU still works on the last submitted frame.
    private inFlight = false;
    private tick = (now: number) => {
        if (this.disposed) return;
        try {
            this.controls.update();
            // On a GPU slower than the display, drop frames instead of queueing them: queued
            // frames add input lag and delay snapshots, which wait for the whole queue.
            if (!this.inFlight && (this.dirty || this.settings.playing || this.settings.rotating)) {
                const dt = Math.min(0.05, Math.max(0, (now - this.previous) / 1000));
                this.previous = now;
                this.draw(dt);
                this.frames++;
                this.inFlight = true;
                const done = () => { this.inFlight = false; };
                this.gpu.gpu.queue.onSubmittedWorkDone().then(done, done);
            } else if (!this.inFlight) {
                this.previous = now;
            }
            if (now - this.statsStart >= 1000) {
                this.onStats?.(Math.round(this.frames * 1000 / (now - this.statsStart)));
                this.frames = 0;
                this.statsStart = now;
            }
            this.frame = requestAnimationFrame(this.tick);
        } catch (e) { this.onError(e); }
    };

    private draw(dt: number) {
        const c = this.character;
        if (!c) return;
        this.dirty = false;
        const { renderer, camera, uniforms: u, targets, settings } = this;
        const timeStep = settings.playing ? dt : 0;
        u.time.value += timeStep;
        const distance = this.controls.getDistance();
        camera.near = Math.max(0.1, Math.min(20, distance - 20));
        camera.far = distance + 300;
        camera.updateProjectionMatrix();
        camera.updateMatrixWorld();
        u.pitch.value = camera.matrixWorldInverse.elements[6];
        if (settings.rotating) {
            settings.angle = (settings.angle + dt * 19) % 360;
            this.onAngle?.(settings.angle);
        }
        const a = MathUtils.degToRad(settings.angle);
        u.light.value.set(Math.sin(a), 0, Math.cos(a)).transformDirection(camera.matrixWorldInverse);
        const visibility = c.update(timeStep, camera.position);
        u.eyes.value = settings.overlay ? visibility : 0;

        const render = (target: RenderTarget, pass: Pass, lines = false) => {
            c.choose(pass, lines);
            renderer.setRenderTarget(target);
            renderer.render(this.scene, camera);
        };
        // Each attachment is populated before a dependent material samples it.
        render(targets.depth, "depth");
        if (c.passes.has("bangs")) render(targets.bangs, "bangs");
        if (c.passes.has("hat")) render(targets.hat, "hat");
        // The overlay is weighted by u.eyes, so a stale target is harmless while the eyes are hidden.
        if (c.passes.has("eyes") && u.eyes.value > 0) render(targets.eyes, "eyes");
        render(targets.color, "color", settings.outline > 0 && settings.mode === 0);
        this.post.render(renderer);
    }

    dispose() {
        if (this.disposed) return;
        this.disposed = true;
        this.request?.abort();
        cancelAnimationFrame(this.frame);
        this.observer.disconnect();
        this.controls.dispose();
        this.character?.dispose();
        this.post.dispose();
        this.targets.dispose();
        this.renderer.dispose();
        this.gpu.dispose();
    }
}
