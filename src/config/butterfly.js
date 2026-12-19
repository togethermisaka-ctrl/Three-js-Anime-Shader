// Shorekeeper's butterfly: material instance parameters shared by the WebGL viewer
// (src/helpers/shorekeeper-butterfly.js) and the WebGPU workbench (gpu/src/props.ts).

export const DEFAULT_VEC = {
    Base_UVSwitch: [1, 0, 0, 0], Base_UV: [1, 1, 0, 0], Base_UV_Offset: [0, 0, 0, 0],
    Base_Refine: [1, 1, 1, 0], Base_ColorTint: [1, 1, 1, 0], Base_EmissiveSwitch: [1, 0, 0, 0],
    Base_AlphaSwitch: [0, 0, 0, 1],
    Second_UVSwitch: [1, 0, 0, 0], Second_UV: [1, 1, 0, 0], Second_Contorl: [0, 1, 1, 0],
    Noise_UVSwitch: [1, 0, 0, 0], Noise_UV: [1, 1, 0, 0],
    Mask_UVSwitch: [1, 0, 0, 0], Mask_UV: [1, 1, 0, 0], Mask_AlphaSwitch: [0, 0, 0, 1],
    Dissolve_UVSwitch: [1, 0, 0, 0], Dissolve_UV: [1, 1, 0, 0], Dissolve_EdgeColor: [0, 0, 0, 0],
    Rim_Color: [1, 1, 1, 1]
};

export const DEFAULT_SCALAR = {
    Base_Alpha_Multiply: 1, Base_Emissive_Add: 0, Base_bUseChannelAsEmissive: 0, Base_bAddSecond: 0,
    Base_Rotation: 0, Base_NoiseStrength: 0, Second_bScreenUV: 0, Second_Rotation: 0,
    Noise_bScreenUV: 0, Noise_Offset: 0, Noise_Strength: 0,
    Mask_Alpha_Multiply: 1, Mask_Invert: 0, Mask_Rotation: 0, Mask_NoiseStrength: 0,
    Dissolve_Dissolve: 1.1, Dissolve_Smooth: 5, Dissolve_MaskLerp: 0, DIssolve_Rotation: 0,
    Dissolve_NoiseStrength: 0, Rim_Intensity: 0, Rim_Range: 1
};

// Parameters requiring manual interpretation because the JSON doesn't include them (the node graph isn't exported), tuned against footage
export const INTERPRETATION = {
    body: {
        uSecondGainScale: 0.6, uNoiseWarp: 1.0,
        uToonRamp: [0.45, 0.12],
        uShadowColor: [0.55, 0.62, 0.85],
        uLightDirView: [-0.35, 0.55, 0.75]
    },
    glow: { uGlowOpacityGain: 2.0, uRimScale: 0.25, uRefineStrength: 0.3, uColorLift: 1.35, uNoiseWarp: 0.4 }
};

// Prop colour grading, applied when the viewer's grading is enabled.
export const GRADE = { exposure: 0.8, gamma: 1.2 };

export const SLOTS = ["Base", "Second", "Noise", "Mask", "Dissolve"];

/** Texture file of a slot, relative to the prop folder (assets/models/props/<char>/). */
export const texturePath = objectPath => `${objectPath.split("/Model/").pop().split("/Texture/").pop().slice(0, -2)}.png`;

/**
 * Resolve a material instance JSON into plain data: every vector and scalar the shader reads,
 * texture paths per slot, the enabled features and the blend state.
 * kind is "body" (masked, toon lit) or "glow" (translucent, unlit).
 */
export function butterflyLayer(json, kind) {
    const vec = structuredClone(DEFAULT_VEC);
    const scalar = { ...DEFAULT_SCALAR };
    for (const [k, c] of Object.entries(json.Colors ?? {}))
        if (k in vec) vec[k] = [c.R, c.G, c.B, c.A];
    for (const [k, v] of Object.entries(json.Scalars ?? {}))
        if (k in scalar) scalar[k] = v;

    const textures = {};
    for (const slot of SLOTS) {
        const path = json.Textures?.[slot]?.ObjectPath;
        if (path) textures[slot] = texturePath(path);
    }

    const sw = json.Switches ?? {};
    const use = {
        noise: Boolean(sw.UseNoise && textures.Noise),
        second: Boolean(sw.UseSecondTex && textures.Second),
        mask: Boolean(sw.UseMaskTex && textures.Mask),
        dissolve: Boolean(sw.UseDissolve && textures.Dissolve),
    };

    const o = json.Properties?.BasePropertyOverrides ?? {};
    const i = INTERPRETATION;
    return {
        kind, vec, scalar, textures, use,
        translucent: o.BlendMode === "BLEND_Translucent",
        twoSided: Boolean(o.TwoSided),
        clip: o.OpacityMaskClipValue ?? 0.3333,
        tuning: {
            glowOpacityGain: i.glow.uGlowOpacityGain, refineStrength: i.glow.uRefineStrength,
            secondGainScale: i.body.uSecondGainScale, colorLift: i.glow.uColorLift,
            noiseWarp: i[kind].uNoiseWarp, rimScale: i.glow.uRimScale,
            toonRamp: i.body.uToonRamp, shadowColor: i.body.uShadowColor, lightDirView: i.body.uLightDirView,
        },
    };
}
