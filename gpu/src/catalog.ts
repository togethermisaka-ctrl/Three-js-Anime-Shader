export type RGB = [number, number, number];
type Point = { x: number; y: number; z: number };

export interface Bands {
    map: string;
    noise: string;
    ramp: string;
    layers: [RGB, RGB];
    flow: RGB;
    edge: RGB;
    position: RGB;
    area: RGB;
    scale: RGB;
    width: RGB;
    down: RGB;
    up: RGB;
    mute: RGB;
    noiseOffset: RGB;
    useNoise: RGB;
    mask: RGB;
    hidden: RGB;
    dark: RGB;
    bright: RGB;
    add: number;
}

export interface MaterialSpec {
    part: string;
    label: string;
    hidden: boolean;
    kind: "face" | "eye" | "body" | "hair" | "heart" | "fx" | "fur" | "tacet" | "other";
    base: string;
    greenCut: number;
    emission?: RGB;
    useAlphaMask: boolean;
    visibility?: string;
    outline?: {
        width: number;
        min: number;
        tint: boolean;
        color?: RGB;
        weight?: number;
        mask?: string;
        blend: number;
        /** Colour-burn strength applied to the base colour. */
        burn: number;
    };
    hairMask?: string;
    tiltedHair?: boolean;
    shadow?: [number, number, number, number];
    offset?: RGB;
    bands?: Bands;
    heartMap?: string;
    earMask?: string;
    /** Alpha threshold, transition width and strength of the body shadow. */
    solidShadow?: RGB;
    sdf?: string;
    faceMask?: string;
    eyebrows?: string;
    width?: number;
    parallax?: string;
    eyeDepth?: number;
    highlight?: string;
    eyeMask?: string;
    normal?: string;
    matcap?: string;
    useNormalAlpha?: boolean;
    ftm?: string;
    idMap?: string;
    subsurface?: RGB;
    skin?: RGB;
    metallicBrightness?: number;
    fx?: string;
    speed?: number;
    sparkle?: string;
    milk?: string;
    milkMask?: string;
    /** Texture coordinate set for unlit Tacet marks: 0 is uv, 4 is the FBX layer 4 (texcoord_4). */
    uvSet?: number;
    /** Tiling of the _FX star layer and of the milky-way pattern. */
    starTiling?: number;
    /** Keep the vertex normal; the normal map then only provides the metal mask. */
    flatNormal?: boolean;
    /** Brightness and saturation of screen-space shadows cast by bangs or headwear. */
    shadowGrade?: [number, number];
}

type Vec4 = [number, number, number, number];

/** One material of an effect prop, resolved from its UE material instance (src/config/butterfly.js). */
export interface PropLayer {
    kind: "body" | "glow";
    vec: Record<string, Vec4>;
    scalar: Record<string, number>;
    /** Texture per slot (Base, Second, Noise, Mask, Dissolve), relative to the prop folder. */
    textures: Partial<Record<"Base" | "Second" | "Noise" | "Mask" | "Dissolve", string>>;
    use: { noise: boolean; second: boolean; mask: boolean; dissolve: boolean };
    translucent: boolean;
    twoSided: boolean;
    clip: number;
    tuning: {
        glowOpacityGain: number; refineStrength: number; secondGainScale: number; colorLift: number;
        noiseWarp: number; rimScale: number; toonRamp: [number, number]; shadowColor: RGB; lightDirView: RGB;
    };
}

/** A separate skinned model whose Root bone follows a character bone. */
export interface PropSpec {
    name: string;
    /** GLB under assets/gpu/, without the extension. */
    model: string;
    /** Texture folder under assets/models/. */
    folder: string;
    bone: string;
    scale: number;
    /** Degrees, XYZ order. */
    rotation: RGB;
    position: RGB;
    layers: PropLayer[];
    /** Colour grade of the prop: exposure, then gamma. */
    grade: { exposure: number; gamma: number };
}

export interface Profile {
    model: string;
    character: string;
    materials: MaterialSpec[];
    camOffset: Point;
    target: Point;
    headAxis: keyof Point;
    headOffset: number;
    forward: keyof Point;
    /** Head axis used for the side-to-side turn; its view component hides the see-through eyes from above. */
    headSide: keyof Point;
    framing: number;
    headwear: number;
    props: PropSpec[];
}

export interface Palette {
    lightTint: RGB;
    shadowTint: RGB;
    ambientTint: RGB;
    rimTint: RGB;
    midTint: RGB;
}

declare const __GPU_CATALOG__: { models: Record<string, Profile>; palettes: Palette[]; fov: number };
export const catalog = __GPU_CATALOG__;
export const names: Record<string, string> = {
    Denia: "默认装束", Denia_2: "Breakdown Form", Denia_3: "Solar5 Outfit", Denia_4: "White Dress",
    "Galbrena-2": "Angel",
};

export function initialProfile(params: URLSearchParams) {
    const requested = params.get("char") || params.get("character") || "";
    return Object.keys(catalog.models).find(id => id.toLowerCase() === requested.toLowerCase()) ?? "Denia";
}

export function asset(path: string) {
    return new URL("../assets/" + path, document.baseURI).href;
}
