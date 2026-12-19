import { cp, readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { defineConfig, normalizePath } from "vite";
import { updateBindings } from "./scripts/shader-linker.mjs";
import { createCatalog } from "./scripts/catalog.mjs";
import { chars } from "./src/config/chars.js";
import { prepareModel, preparePropModel } from "./scripts/models.mjs";
import { props } from "./src/config/props.js";

// The generated TS file is the sole module imported by Three.js. Rebuild it
// on source edits too, including changes to nested WGSL libraries.
export function shaderUpdates(root = resolve("gpu")) {
    const dir = normalizePath(resolve(root, "shaders")) + "/";
    let pending = Promise.resolve();
    return {
        name: "wgsl-bindings",
        apply: "serve",
        async configureServer() {
            await updateBindings({ root });
        },
        async hotUpdate({ file }) {
            if (this.environment.name !== "client" || !normalizePath(file).startsWith(dir) || !file.endsWith(".wgsl")) return;
            const job = pending.then(() => updateBindings({ root }));
            pending = job.catch(() => {});
            await job;
            // Vite reloads the page when bindings.ts actually changes.
            return [];
        },
    };
}

// Models, animations and textures are addressed by name at runtime.
export default defineConfig(async () => {
    const textures = await readdir("assets/models/textures", { recursive: true });
    return {
        base: "./",
        build: {
            outDir: "build",
            rollupOptions: { input: ["index.html", "gpu/index.html"] },
        },
        define: {
            __TEXTURE_FILES__: JSON.stringify(textures.map(path => path.replaceAll("\\", "/"))),
            __GPU_CATALOG__: JSON.stringify(createCatalog()),
        },
        plugins: [shaderUpdates(), {
            name: "character-models",
            configureServer(server) {
                server.middlewares.use(async (req, res, next) => {
                    const [, char, prop, id] = /^\/assets\/gpu\/(?:props\/(\w+)\/(\w+)|(\w+))\.glb(?:\?|$)/.exec(req.url) ?? [];
                    const build = id ? Object.hasOwn(chars, id) && (() => prepareModel(id))
                        : char && props[char]?.some(p => p.name === prop) && (() => preparePropModel(char, prop));
                    if (!build) return next();
                    try {
                        const bytes = await readFile(await build());
                        res.writeHead(200, {
                            "Content-Type": "model/gltf-binary", "Content-Length": bytes.length,
                            "Cache-Control": "no-store",
                        });
                        res.end(bytes);
                    } catch (error) { next(error); }
                });
            },
            async generateBundle() {
                for (const id of Object.keys(chars)) {
                    this.emitFile({ type: "asset", fileName: `assets/gpu/${id}.glb`,
                        source: await readFile(await prepareModel(id)) });
                }
                for (const [char, list] of Object.entries(props)) {
                    for (const { name } of list) {
                        this.emitFile({ type: "asset", fileName: `assets/gpu/props/${char}/${name}.glb`,
                            source: await readFile(await preparePropModel(char, name)) });
                    }
                }
            },
        }, {
            name: "copy-viewer-resources",
            async writeBundle({ dir }) {
                for (const folder of ["assets", "shaders"]) {
                    await cp(folder, join(dir, folder), { recursive: true });
                }
            },
        }],
    };
});
