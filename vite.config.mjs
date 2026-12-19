import { cp, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { defineConfig } from "vite";
import { createCatalog } from "./scripts/catalog.mjs";
import { chars } from "./src/config/chars.js";
import { prepareModel } from "./scripts/models.mjs";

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
        // WGSL is linked into gpu/src/bindings.ts by npm run shaders, so no WGSL loader is needed here.
        plugins: [{
            name: "character-models",
            configureServer(server) {
                server.middlewares.use(async (req, res, next) => {
                    const id = /^\/assets\/gpu\/(\w+)\.glb(?:\?|$)/.exec(req.url)?.[1];
                    if (!id || !Object.hasOwn(chars, id)) return next();
                    try {
                        const bytes = await readFile(await prepareModel(id));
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
