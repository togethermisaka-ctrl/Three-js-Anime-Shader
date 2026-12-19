export fn outlinePosition(
    p: vec3f, n: vec3f, width: f32, minimum: f32, weight: f32, scale: f32, baseline: f32
) -> vec3f {
    let distanceFactor = min(1.0 + abs(-p.z / max(baseline, 0.01) - 1.0), 2.0);
    let offset = n.xy * inverseSqrt(max(dot(n.xy, n.xy), 1e-6));
    return p + vec3f(offset * max(width * weight, minimum) * scale * distanceFactor, 0.0);
}

// Colour-burned base colour, partly lit, capped in brightness, then blended with the material's ink.
export fn outlineColor(base: vec3f, ink: vec3f, blend: f32, burn: f32, light: vec3f) -> vec3f {
    let dark = mix(vec3f(1.0), light, 0.667) * mix(base, 1.0 - (1.0 - base) / max(base, vec3f(0.0001)), burn);
    let limit = max(max(dark.x, dark.y), max(dark.z, 0.0001));
    return max(mix(dark * min(0.25 / limit, 1.0), ink, blend), vec3f(0.0));
}
