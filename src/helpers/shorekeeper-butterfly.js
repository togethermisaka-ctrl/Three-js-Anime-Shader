// Rewrote most of Claude's implementation to match my style and make it easier for me to work with and maintain within my character prop system.
// The parameters are resolved in src/config/butterfly.js, shared with the WebGPU workbench.

import * as THREE from 'three';
import { loadTex } from "../utils/three-utils.js";
import { butterflyLayer, SLOTS } from "../config/butterfly.js";

const WHITE = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
WHITE.needsUpdate = true;

export async function createButterflyMat(uniforms, json, kind, propsPath, vertexShader, fragmentShader) {
    const layer = butterflyLayer(json, kind);
    const t = layer.tuning;
    uniforms = {
        ...uniforms,

        uGlowOpacityGain: { value: t.glowOpacityGain },
        uRefineStrength: { value: t.refineStrength },
        uSecondGainScale: { value: t.secondGainScale },
        uColorLift: { value: t.colorLift },
        uNoiseWarp: { value: t.noiseWarp },
        uRimScale: { value: t.rimScale },

        OpacityMaskClipValue: { value: layer.clip },

        uToonRamp: { value: t.toonRamp },
        uShadowColor: { value: t.shadowColor },
        uLightDirView: { value: t.lightDirView }
    };

    for (const values of [layer.vec, layer.scalar])
        for (const [k, v] of Object.entries(values))
            uniforms[k] = { value: v };

    await Promise.all(SLOTS.map(async slot => { // slot names match the uniform names
        const path = layer.textures[slot];

        if (!path) {
            uniforms[slot] = { value: WHITE };
            return;
        }

        const tex = await loadTex(`${propsPath}${path}`, false);
        tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
        uniforms[slot] = { value: tex };
    }));

    const defines = {};

    if (kind === "body") {
        defines.LAYER_BODY = "";
    } else {
        defines.LAYER_GLOW = "";
        defines.SECOND_AS_TINT = "";
    }

    if (layer.use.noise) defines.USE_NOISE = "";
    if (layer.use.second) defines.USE_SECOND = "";
    if (layer.use.mask) defines.USE_MASK = "";
    if (layer.use.dissolve) defines.USE_DISSOLVE = "";

    return new THREE.ShaderMaterial({
        uniforms, defines, vertexShader, fragmentShader,
        side: layer.twoSided ? THREE.DoubleSide : THREE.FrontSide,
        transparent: layer.translucent,
        depthWrite: !layer.translucent
    });
}
