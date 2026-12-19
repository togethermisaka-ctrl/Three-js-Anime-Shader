import { HalfFloatType, LinearFilter, NearestFilter, RedFormat, RenderTarget, RGBAFormat } from "three/webgpu";

function target(name: string, depthOnly = false, samples = 0, depth = true) {
    const filter = depthOnly ? NearestFilter : LinearFilter;
    const t = new RenderTarget(1, 1, {
        format: depthOnly ? RedFormat : RGBAFormat,
        type: HalfFloatType, magFilter: filter, minFilter: filter,
        samples, depthBuffer: depth, generateMipmaps: false,
    });
    t.texture.name = name;
    return t;
}

export class Targets {
    readonly depth = target("All depth", true);
    readonly bangs = target("Fringe depth", true);
    readonly hat = target("Headwear depth", true);
    readonly eyes = target("Eyes overlay");
    readonly color = target("Toon surface", false, 4);
    readonly bloomX = target("Horizontal bloom", false, 0, false);
    readonly bloomY = target("Vertical bloom", false, 0, false);

    resize(width: number, height: number) {
        for (const t of [this.depth, this.bangs, this.hat, this.eyes, this.color]) t.setSize(width, height);
        for (const t of [this.bloomX, this.bloomY]) t.setSize(Math.ceil(width / 3), Math.ceil(height / 3));
    }

    dispose() {
        for (const t of Object.values(this)) t.dispose();
    }
}
