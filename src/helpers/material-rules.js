// WebGL side of src/config/materials.js: the scalar rules are translated into this viewer's
// uniforms and defines, so both renderers read one table. Rules that need extra textures or
// render targets (Denia's FX and milky way, visibility masks, Shorekeeper's up-depth pass)
// stay in ApplyMats.js; rules only the workbench uses are listed as such.
import { rulesFor } from "../config/materials.js";

const translate = {
    // Iuno's Tacet part is lit: drop the unlit decal path.
    kind: (value, defines) => { if (value !== "tacet") delete defines.IS_TACET; },
    tiltedHair: (value, defines) => { defines.USE_TANGENT_BASIS = value; },
    offset: (value, defines, uniforms) => { uniforms.hairOffset = { value }; },
    emission: (value, defines, uniforms) => { if (value === null) uniforms.hasEmission = { value: false }; },
    greenCut: (value, defines, uniforms) => { uniforms.gCutoff = { value }; },
    metallicBrightness: (value, defines, uniforms) => { uniforms.metallicBrightness = { value }; },
    useNormalAlpha: (value, defines, uniforms) => { uniforms.useNrmA = { value }; },
    subsurface: (value, defines, uniforms) => { if (value === null) uniforms.subsurfaceColor.value = [0, 0, 0]; },
    skin: (value, defines, uniforms) => { if (value === null) uniforms.skinSubsurfaceColor.value = [0, 0, 0]; },
    uvSet: (value, defines, uniforms) => { uniforms.useUv4 = { value: value === 4 }; },
    starTiling: (value, defines, uniforms) => { uniforms.starTiling = { value }; },
};
// Read by the WebGPU workbench only. fx is handled with the rest of Denia's star effects in ApplyMats.js.
const workbenchOnly = new Set(["fx", "ftm", "flatNormal", "shadowGrade"]);

/** Apply the rules of a model (and of its texture-only skin) to one part. */
export function applyMaterialRules(model, skin, label, defines, uniforms) {
    for (const [key, value] of Object.entries(rulesFor(model, skin, label))) {
        if (workbenchOnly.has(key)) continue;
        const apply = translate[key];
        if (!apply) throw new Error(`Material rule ${key} has no WebGL translation`);
        apply(value, defines, uniforms);
    }
}
