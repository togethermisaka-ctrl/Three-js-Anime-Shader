import { LinearFilter, RepeatWrapping, SRGBColorSpace, Texture, TextureLoader } from "three/webgpu";
import { asset } from "./catalog";

type Usage = "color" | "data" | "ramp" | "pattern" | "mask";

// Per-character ownership avoids carrying every previously viewed outfit in VRAM.
export class Textures {
    private readonly loader = new TextureLoader();
    private readonly textures = new Map<string, Texture>();
    private readonly pending: Promise<void>[] = [];

    get(path: string, usage: Usage = "data") {
        const key = usage + ":" + path;
        const existing = this.textures.get(key);
        if (existing) return existing;
        let map!: Texture;
        this.pending.push(new Promise<void>((resolve, reject) => {
            map = this.loader.load(asset("models/textures/" + path), () => resolve(), undefined,
                () => reject(new Error("贴图加载失败 · " + path)));
        }));
        map.name = path;
        if (usage === "color" || usage === "pattern") {
            map.colorSpace = SRGBColorSpace;
            map.anisotropy = 4;
        } else {
            map.generateMipmaps = false;
            map.minFilter = LinearFilter;
        }
        if (usage === "ramp") map.flipY = false;
        if (usage === "pattern" || usage === "mask") map.wrapS = map.wrapT = RepeatWrapping;
        this.textures.set(key, map);
        return map;
    }

    ready() {
        return Promise.all(this.pending);
    }

    dispose() {
        for (const map of this.textures.values()) map.dispose();
        this.textures.clear();
    }
}
