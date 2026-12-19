// Prepasses store positive view-space distances, with zero reserved for the background.
// WebGPU screen coordinates increase downwards.
fn depthAt(depthMap: texture_2d<f32>, st: vec2f) -> f32 {
    let size = vec2i(textureDimensions(depthMap));
    let p = clamp(vec2i(st * vec2f(size)), vec2i(0), size - 1);
    return textureLoad(depthMap, p, 0).r;
}

export fn rimLight(depthMap: texture_2d<f32>, st: vec2f, depth: f32, n: vec3f, l: vec3f, v: vec3f, width: f32) -> f32 {
    let nl = max(dot(n, l), 0.0);
    let facing = max(0.8 - max(dot(n, v), 0.0), 0.0);
    let backlight = smoothstep(0.0, 1.0, (-0.5 - dot(l, v)) * 2.0);
    // Narrow the rim as the camera moves away (distances in centimetres, as in the reference).
    let cm = min(depth * 100.0, 3000.0);
    var fade = (3000.0 - cm) / 3000.0;
    fade *= fade; fade *= fade; fade *= fade;
    let near = 0.5 * ((50.0 - min(cm, 50.0)) * 0.02 - 1.0 + fade);
    let reach = ((nl + 1.0) * 0.00375 + 0.0075) * facing * (backlight + 1.0) * (near + 1.0);
    let delta = n.xy * inverseSqrt(max(dot(n.xy, n.xy), 0.000001)) * vec2f(1.0, -0.5);
    let other = depthAt(depthMap, st + delta * width * reach);
    let gap = select(other - depth, 1000.0, other <= 0.001);
    return smoothstep(0.74, 0.76, gap * min(nl + (1.0 - nl) * 0.08, 1.0));
}

export fn bangsVisibility(depthMap: texture_2d<f32>, st: vec2f, depth: f32, n: vec3f, l: vec3f, mask: f32) -> f32 {
    let dir = l.xy * max(dot(n, l), 0.0) + vec2f(0.0, 0.5);
    let offset = dir * inverseSqrt(max(dot(dir, dir), 1e-6)) * vec2f(1.0, -1.0);
    let sampleAt = st + offset * (400.0 / depth) / vec2f(textureDimensions(depthMap));
    let other = depthAt(depthMap, sampleAt);
    return select(clamp(other - depth + 1.0 + mask, 0.0, 1.0), 1.0, other <= 0.001);
}

export fn headwearVisibility(depthMap: texture_2d<f32>, st: vec2f, depth: f32, distance: f32) -> f32 {
    let span = 2.0 * distance / (depth * f32(textureDimensions(depthMap).y));
    var occlusion = 0.0;
    for (var i = 0; i < 64; i++) {
        let t = (f32(i) + 0.5) / 64.0;
        let p = st - vec2f(0.0, span * t * t);
        if (p.y < 0.0) { break; }
        let gap = depth - depthAt(depthMap, p);
        let hit = smoothstep(0.5, 0.55, gap) * (1.0 - smoothstep(6.0, 6.3, gap));
        occlusion = max(occlusion, hit);
        if (occlusion >= 0.53) { break; }
    }
    return smoothstep(0.47, 0.53, 1.0 - occlusion);
}
