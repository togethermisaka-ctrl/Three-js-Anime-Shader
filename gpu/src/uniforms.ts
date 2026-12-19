import { Color, Vector3 } from "three/webgpu";
import { uniform } from "three/tsl";
import { catalog } from "./catalog";
import { defaults, type Settings } from "./settings";

export function createUniforms() {
    const values = {
        light: uniform(new Vector3()),
        lightTint: uniform(new Vector3()),
        shadowTint: uniform(new Vector3()),
        ambientTint: uniform(new Vector3()),
        rimTint: uniform(new Vector3()),
        midTint: uniform(new Vector3()),
        strength: uniform(1),
        exposure: uniform(0.5),
        saturation: uniform(1),
        pitch: uniform(0),
        outline: uniform(1),
        mode: uniform(0),
        glow: uniform(0),
        rim: uniform(0.4),
        shadows: uniform(1),
        time: uniform(0),
        eyes: uniform(1),
        distance: uniform(100),
        /** Depth at which outlines have their base width (half the reference camera's depth of the model origin, as in WebGL). */
        outlineBaseline: uniform(50),
    };
    const color = new Color();
    function sync(settings: Settings) {
        const p = catalog.palettes[settings.palette];
        for (const name of ["lightTint", "shadowTint", "ambientTint", "rimTint"] as const) {
            color.setHex(p[name]);
            values[name].value.set(color.r, color.g, color.b);
        }
        if (p.isCool) values.midTint.value.setScalar(1);
        else values.midTint.value.lerpVectors(values.lightTint.value, values.shadowTint.value, 0.5);
        values.strength.value = p.tintStrength;
        values.mode.value = settings.mode;
        values.shadows.value = Number(settings.shadows);
        values.exposure.value = settings.exposure;
        values.saturation.value = settings.saturation;
        values.outline.value = settings.outline;
        values.rim.value = settings.rim;
        values.glow.value = settings.mode ? 0 : settings.glow;
    }
    sync(defaults);
    return { ...values, sync };
}
export type Uniforms = ReturnType<typeof createUniforms>;
