import { HalfFloatType, LinearFilter, NearestFilter, RedFormat, RenderTarget, RGBAFormat } from "three/webgpu";

function target(name: string, depthOnly = false, samples = 0) {
    const filter = depthOnly ? NearestFilter : LinearFilter;
    const t = new RenderTarget(1, 1, {
        format: depthOnly ? RedFormat : RGBAFormat,
        type: HalfFloatType, magFilter: filter, minFilter: filter,
        samples, depthBuffer: true, generateMipmaps: false,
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

    resize(width: number, height: number) {
        for (const t of [this.depth, this.bangs, this.hat, this.eyes, this.color]) t.setSize(width, height);
    }

    dispose() {
        for (const t of Object.values(this)) t.dispose();
    }
}
