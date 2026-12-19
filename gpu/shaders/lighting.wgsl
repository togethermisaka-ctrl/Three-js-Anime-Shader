import { gtCurve, chroma } from "./common/tone.wgsl";
import { smootherstep } from "./common/math.wgsl";

export fn diffuseBand(nl: f32, occlusion: f32) -> f32 {
    return smootherstep(0.0, 0.4, nl) * smoothstep(0.0, 0.2, occlusion);
}

export fn shadeSurface(
    rgb: vec3f, n: vec3f, v: vec3f, l: vec3f, direct: f32, rim: f32,
    lightTint: vec3f, shadowTint: vec3f, ambientTint: vec3f, rimTint: vec3f,
    strength: f32, invRough: f32, metal: f32, cap: vec4f, brightness: f32
) -> vec3f {
    let lit = 0.4 * chroma(lightTint, strength);
    let unlit = chroma(shadowTint, strength);
    let shadow = 1.0 - direct - min(rim, 1.0);
    let halfVec = l + v;
    let nh = clamp(dot(n, halfVec) * inverseSqrt(max(dot(halfVec, halfVec), 1e-6)), 0.0, 1.0);
    let nhSpec = pow(nh, 20.0) * (invRough + 0.03) * direct;
    let spec = (-0.3 + clamp((nhSpec - 0.01) / 0.51, 0.0, 1.0) * 5.52) * 0.1 * (invRough + 1.0);
    // GLSL uses smootherstep here; smoothstep measures closer to the reference frames (npm run compare).
    let ramp = 1.07 - smoothstep(0.3, 1.0, cap.a) * 3.65 - shadow;
    let metallicSpec = mix(ramp * (1.0 - invRough), 1.5, step(0.99, ramp) * invRough) * mix(1.0, 0.2, shadow);
    let albedo = rgb * mix(vec3f(1.0), chroma(cap.rgb, 0.0), metal) * (1.0 + metal * brightness);
    let f0 = mix(vec3f(0.04), albedo, metal);
    // Unclamped below like the reference: on strands whose smoothed normal faces away (n·v < 0) the
    // grazing term grows past 1 and deepens the negative specular, which darkens Augusta's long hair.
    let grazing = 1.0 - min(dot(n, v), 1.0);
    let fresnel = f0 + (1.0 - f0) * (grazing * grazing * grazing * grazing * grazing);
    let highlight = lit * mix(spec, metallicSpec, metal) * fresnel;
    let irradiance = lit * direct + highlight + rim * 0.4 * chroma(rimTint, strength) + chroma(ambientTint, strength);
    return max(vec3f(0.0), albedo * irradiance * mix(vec3f(1.0), unlit, shadow));
}

// Output is display encoded. The composer writes to a linear canvas with no second sRGB conversion.
export fn grade(rgb: vec3f, exposure: f32, saturation: f32) -> vec3f {
    return chroma(pow(gtCurve(rgb * exposure), vec3f(1.0 / 1.55)), saturation);
}

export fn inspectMode(color: vec3f, albedo: vec3f, n: vec3f, depth: f32, distance: f32, mode: f32) -> vec3f {
    if (mode == 1.0) { return pow(max(albedo, vec3f(0.0)), vec3f(1.0 / 2.2)); }
    if (mode == 2.0) { return n * 0.5 + 0.5; }
    if (mode == 3.0) { return vec3f(1.0 - smoothstep(0.5 * distance, 1.4 * distance, depth)); }
    return color;
}
