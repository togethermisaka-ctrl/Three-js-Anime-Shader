// Keep startup and the WebGL fallback independent of Three.js and WebGPU.
export const defaults = {
    palette: 1, angle: 22, exposure: 0.50, saturation: 1, outline: 1,
    rim: 0.408, glow: 0.275, mode: 0, shadows: true, overlay: true,
    rotating: false, playing: true,
};
export type Settings = typeof defaults;
