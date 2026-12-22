import { existsSync, readFileSync, readdirSync } from "node:fs";
import { chars } from "../src/config/chars.js";
import { config } from "../src/config/config.js";
import { hiddenParts, mmdOutlineWeights, rulesFor } from "../src/config/materials.js";
import { props } from "../src/config/props.js";
import { butterflyLayer, GRADE } from "../src/config/butterfly.js";

const folder = "assets/models/textures";
const body = new Set(["Up", "Down", "Cloth", "Body", "Alpha", "Item", "Taiyangguan"]);
const noOutline = new Set(["Eye", "Fur", "Alpha", "Tacet", "Fx"]);

function rgb(c) {
    return c ? [c.R, c.G, c.B] : undefined;
}

const ruleKeys = new Set(["kind", "greenCut", "metallicBrightness", "useNormalAlpha", "subsurface", "skin",
    "uvSet", "starTiling", "offset", "emission", "ftm", "tiltedHair", "flatNormal", "shadowGrade"]);

function applyRules(mat, rules, label) {
    for (const [key, value] of Object.entries(rules)) {
        if (key === "fx") continue; // Resolved to a texture path while building the material.
        if (!ruleKeys.has(key)) throw new Error(`Unknown material rule ${key} for ${label}`);
        if (value === null) delete mat[key];
        else mat[key] = value;
    }
    return mat;
}

export function createCatalog() {
    const files = new Set(readdirSync(folder, { recursive: true }).map(s => s.replaceAll("\\", "/")));
    const optional = (...paths) => paths.find(p => files.has(p));
    const required = (...paths) => {
        const path = optional(...paths);
        if (!path) throw new Error(`Missing base texture: ${paths.join(" or ")}`);
        return path;
    };
    const data = path => files.has(path)
        ? JSON.parse(readFileSync(`${folder}/${path}`, "utf8").replace(/^\uFEFF/, "")) : {};

    function makeMaterial(id, char, label, skin) {
        const part = label === "Up02" ? "Up" : label;
        const prefix = `${id}/${char.texPrefix}`;
        const tex = prefix + part;
        const mi = prefix.replace("T_", "MI_");
        const { Scalars: s = {}, Colors: c = {}, Switches: switches = {}, Textures: paths = {} } = data(mi + label + ".json");
        const { Scalars: line = {}, Colors: ink = {}, Switches: flags = {} } = data(mi + part + "_OL.json");
        const rules = rulesFor(id, skin?.folder, label);
        const kind = rules.kind ?? (body.has(part) ? "body" : ["Bangs", "Hair"].includes(part) ? "hair" :
            ["Face", "Eye", "Fur", "Fx", "Tacet"].includes(part) ? part.toLowerCase() : "other");
        const matcapPath = paths.MatCapTex?.ObjectPath?.split("Texture/").pop().replace(/\.1$/, ".png");
        const tint = rgb(ink.OutlineColorTint);
        const color = flags.UseMainTex ? tint : rgb(ink.OutlineColor) ?? tint;
        const mat = {
            part, kind, label, hidden: hiddenParts.has(label),
            base: part === "Fur" ? required("T_Fur_M.png") : skin?.parts.includes(part)
                ? required(`${skin.folder}/${skin.texPrefix}${part}_D.png`) : required(tex + "_D.png"),
            useAlphaMask: !!switches.UseMainTexA,
            emission: switches.UseMainTexA && rgb(c.EmissionColor)?.some(x => x > 0) ? rgb(c.EmissionColor) : undefined,
            greenCut: 0,
            visibility: part === "Body" ? optional(tex + "_VisibilityMask.png") : undefined,
            outline: noOutline.has(part) ? undefined : {
                width: line.OutlineWidth || 0, min: line.MinWidth ?? 0,
                tint: !!flags.UseMainTex,
                color: color?.some(x => x > 0) ? color : undefined,
                mask: char.isMmd && part === "Face" ? optional("Face/Face_OutlineMask.png") : optional(tex + "_OutlineMask.png"),
                weight: char.isMmd ? (mmdOutlineWeights[part] ?? 0.25) : part === "Taiyangguan" ? 0.298 : undefined,
                blend: part === "Bangs" ? char.bangsOutlineColorsBlend : 0.5,
                burn: kind === "hair" ? char.outlineHairBurnStrength : 1,
            },
        };
        if (kind === "body") {
            if (mat.useAlphaMask)
                mat.solidShadow = [s.SolidShadowProcess ?? 0.5, s.SolidShadowWidth ?? 0.8, s.SolidShadowStrength ?? 1];
            mat.normal = optional(tex + "_N.png");
            mat.ftm = optional(tex + "_FTM.png");
            mat.idMap = optional(tex + "_ID.png");
            if (mat.normal) mat.matcap = optional(matcapPath, "CharacterCubeMaps/T_MC_premake09_D.png");
            mat.metallicBrightness = 1;
            mat.useNormalAlpha = true;
            mat.subsurface = rgb(c.SubsurfaceColor);
            mat.skin = rgb(c.SkinSubsurfaceColor);
        }
        if (kind === "face") {
            mat.earMask = required("Face/Face_EarMask.png");
            mat.sdf = required("Face/T_FemaleMFace_SDF.png");
            mat.width = Math.max(s.SDFSmoothness ?? 0.025, s.ShadowWidth ?? 0.025);
            mat.faceMask = required(tex + "_HET.png", "Face/Face_HET.png");
            mat.eyebrows = required(tex + "_EyebrowsHET.png", char.useOldEyebrowsHet ?
                "Face/Face_EyebrowsHET_0.png" : "Face/Face_EyebrowsHET.png");
        }
        if (kind === "eye") {
            mat.eyeMask = required(tex + "_HET.png", "Eyes/Eye_HET.png");
            mat.parallax = required("Eyes/T_HDMF_EM.png");
            mat.eyeDepth = 1.5 * (s.ParallaxHeight ?? 0.1);
            if (char.useEyeHighlights) mat.highlight = optional(`${id}/${char.eyeHighlight}.png`);
        }
        if (kind === "hair") {
            mat.hairMask = optional(tex + "_HM.png");
            if (part === "Bangs" && optional(prefix + "_Skin.png")) {
                mat.shadow = [s.ShadowProcess ?? 0.7, s.ShadowWidth ?? 0.05,
                    s.SolidShadowProcess ?? 0.5, s.SolidShadowWidth ?? 0.8];
                mat.offset = [s.MaskShadowOffsetStrength ?? 0, s.ShadowOffsetAdjustFactor ?? 1, s.ShadowOffsetPower ?? 1];
                const map = optional(tex + "_HN.png"), ramp = optional(prefix + "Hair_HR.png");
                if (map && ramp) {
                    const vec = (key, fallback = 0) => [0, 1, 2].map(i => s[`${i}_${key}`] ?? fallback);
                    mat.bands = {
                        map, ramp, noise: required("T_HairNoise_M.png"),
                        flow: vec("FlowMin"), edge: vec("EdgeLift"), position: vec("Position", 0.5),
                        area: vec("ScaleArea"), scale: vec("Scale", 1), width: vec("Width", 0.2),
                        down: vec("NoiseDownIntensity"), up: vec("NoiseUpIntensity"),
                        mute: vec("UseMiddleMute"), noiseOffset: vec("UseNoiseOffset"), useNoise: vec("UseNoise", 1),
                        mask: vec("HairMaskChannel"), hidden: vec("HairRimHiddenChannel"),
                        dark: vec("HighlightColorIntensity_Dark", 1), bright: vec("HighlightColorIntensity", 1),
                        add: s.UseAdd ?? 0,
                        layers: [1, 2].map(i => [s[`${i}_TilingU`] ?? 1, s[`${i}_OffsetU`] ?? 0, s[`${i}_Intensity`] ?? 0]),
                    };
                }
            }
        }
        if (kind === "tacet") mat.uvSet = 4;
        if (kind === "heart") mat.heartMap = required(prefix + "Heart_ID.png");
        if (rules.fx) mat.fx = required(tex + "_FX.png");
        mat.milkMask = optional(tex + "_MilkwayMask.png");
        if (mat.milkMask || mat.fx || kind === "fx") {
            mat.speed = s.SparkleTimeSpeed || -0.04;
            mat.sparkle = required("T_Sparkle_SDF.png");
            // Star layers tile at half the 8× sparkle tiling unless a rule overrides it.
            mat.starTiling = 4;
            if (mat.milkMask || kind === "fx")
                mat.milk = required(part === "Cloth" ? "T_Wenli_230046.png" : "T_Wenli_10025.png");
        }
        return applyRules(mat, rules, label);
    }
    // Props are separate skinned models whose Root bone follows a character bone.
    function makeProp(key, prop, scale) {
        if (prop.shader !== "butterfly") throw new Error(`Unsupported prop shader ${prop.shader} for ${prop.name}`);
        const dir = `assets/models/props/${key}/`;
        const json = suffix => JSON.parse(readFileSync(`${dir}MI_${prop.name}${suffix}.json`, "utf8").replace(/^\uFEFF/, ""));
        const layers = [butterflyLayer(json(""), "body"), butterflyLayer(json("_2"), "glow")];
        for (const layer of layers) {
            for (const path of Object.values(layer.textures))
                if (!existsSync(dir + path)) throw new Error(`Missing prop texture ${dir}${path}`);
        }
        return {
            name: prop.name, model: `props/${key}/${prop.name}`, folder: `props/${key}/`,
            bone: prop.parentBone, scale: prop.scale,
            rotation: [prop.rotation.x, prop.rotation.y, prop.rotation.z],
            position: [prop.position.x * scale, prop.position.y * scale, prop.position.z * scale],
            layers, grade: GRADE,
        };
    }
    const models = {};
    for (const [id, c] of Object.entries(chars)) {
        for (const skin of [null, ...Object.values(c.skins)]) {
            const materials = c.parts.map(part => makeMaterial(id, c, part, skin));
            const widths = materials.map(m => m.outline?.width).filter(Boolean);
            const fallback = widths.length ? widths.reduce((a,b) => a+b) / widths.length : 0.09;
            for (const m of materials) if (m.outline) m.outline.width ||= fallback;
            models[skin?.folder ?? id] = {
                model: id, character: id.split("_")[0], materials, camOffset: c.camOffset, target: c.controlsOffset,
                headAxis: c.headRotAxisUpDown, headOffset: c.headOffsetY, forward: c.headForward,
                headSide: c.headRotAxis, framing: c.studioFraming,
                headwear: c.uniforms?.Bangs?.maxRayDistance?.value ?? 0,
                props: (props[skin?.folder ?? id] ?? []).map(prop => makeProp(skin?.folder ?? id, prop, c.scale ?? 1)),
            };
        }
    }
    const palettes = config.PALETTES.map(p => ({
        lightTint: p.lightTint.value.toArray(), shadowTint: p.shadowTint.value.toArray(),
        rimTint: p.rimTint.value.toArray(), ambientTint: p.ambientTint.value.toArray(),
        midTint: p.middleTint.value.toArray(),
    }));
    return { models, palettes, fov: config.FOV };
}
