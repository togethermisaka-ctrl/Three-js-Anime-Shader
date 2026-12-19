// Per-character material rules for the WebGPU workbench.
//
// The shading algorithms live in gpu/shaders and stay character-agnostic. scripts/catalog.mjs
// derives a material spec for each part from the textures and exported game material data;
// the entries here are the hand-tuned exceptions the WebGL viewer hard-codes in ApplyMats.js.
//
// Shape: { [model id]: { [part label or "*"]: Partial<MaterialSpec> } }. "*" applies to every
// part of the model, then the part entry is merged on top. A value of null removes the field.
// Unknown keys are rejected by the catalog so typos fail the build. fx: true enables the
// <part>_FX.png star layer (only Denia's outfits use it, although other folders ship one).

const deniaUp = { greenCut: 0.55 };

export const materialRules = {
    Iuno: {
        "*": { metallicBrightness: 1.4 },
        Tacet: { kind: "other" }, // The WebGL viewer drops IS_TACET, so the part is lit.
    },
    Galbrena: {
        Up: { subsurface: null, skin: null },
        Down: { subsurface: null, skin: null },
        Tacet: { uvSet: 0 },
    },
    Denia: {
        Up: deniaUp,
        Hair: { fx: true, starTiling: 5 },
        Down: { fx: true },
    },
    Denia_2: {
        Up: deniaUp,
        Hair: { fx: true, starTiling: 6 },
        Down: { fx: true, subsurface: null },
    },
    Denia_4: {
        Hair: { fx: true, starTiling: 5 },
    },
    Augusta: {
        // The sun crest has no tangent-space detail; its normal map only marks metal.
        Taiyangguan: { metallicBrightness: 3, flatNormal: true },
    },
    Shorekeeper: {
        "*": { useNormalAlpha: false },
        Bangs: { shadowGrade: [0.8, 1.4] },
    },
};

// Vertex colour G scales the outline width. MMD exports carry no usable vertex colours, so the
// WebGL viewer substitutes per-part averages of the original game models.
export const mmdOutlineWeights = {
    Face: 0.21119, Bangs: 0.1565, BengdaiBangs02: 0.1565, Hair: 0.17206, Up: 0.32715, Body: 0.32715,
    Down: 0.32149, Bengdai: 0.32149, Cloth: 0.34079,
};
