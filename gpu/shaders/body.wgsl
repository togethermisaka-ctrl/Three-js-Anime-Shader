import { smootherstep } from "./common/math.wgsl";

export fn solidShadow(alpha: f32, ramp: vec3f) -> f32 {
    let level = min(min(alpha, 0.5) * 2.0 / max(ramp.x, 0.001), 1.0);
    return mix(1.0, clamp((level - 0.5) / max(ramp.y, 0.001) + 0.5, 0.0, 1.0), ramp.z);
}

export fn mappedNormal(n: vec3f, t: vec3f, b: vec3f, packed: vec2f) -> vec3f {
    let xy = packed * 2.0 - 1.0;
    let z = sqrt(max(1e-6, 1.0 - dot(xy, xy)));
    return normalize(t * xy.x + b * xy.y + n * z);
}

export fn matcapCoords(n: vec3f, v: vec3f, l: vec3f) -> vec2f {
    let sum = reflect(v, n) + reflect(l, n) * max(dot(n, l), 0.0);
    let r = sum * inverseSqrt(max(dot(sum, sum), 1e-6));
    return r.xy / max(2.0 * length(r + vec3f(0.0, 0.0, 1.0)), 1e-4) + 0.5;
}

export fn metalMask(pack: vec4f, mask: f32, useAlpha: f32) -> f32 {
    let inv = (1.0 - pack.a) * useAlpha;
    return max(max(pack.b * step(0.5, pack.b), inv * step(0.425, inv)), smootherstep(0.7, 1.0, mask));
}

export fn scatter(rgb: vec3f, nl: f32, diffuse: f32, skin: f32, metal: f32,
                  fabricTint: vec3f, skinTint: vec3f, midTint: vec3f) -> vec3f {
    let tint = mix(fabricTint, skinTint, skin) * midTint;
    let amount = clamp((diffuse - smootherstep(0.0, 0.5, nl)) * 3.0 - metal, 0.0, 1.0);
    return mix(rgb, tint, select(0.0, amount, dot(tint, tint) > 0.0));
}
