export fn bangsLight(nl: f32, mask: f32, ao: f32, shadow: vec4f, offset: vec3f) -> f32 {
    let shift = offset.x * pow(max(0.0001, mask * offset.y), offset.z);
    let x = (nl * 0.5 + 0.5 - shadow.x + shadow.y + shift) / max(0.0001, shadow.y * 2.0);
    let solid = min(min(ao, 0.5) * 2.0 / max(0.001, shadow.z), 1.0) - (0.5 - shadow.w * 0.5);
    return smoothstep(0.0, 1.0, x) * clamp(solid / max(0.001, shadow.w), 0.0, 1.0);
}

export fn bandCoords(
    y: f32, pitch: f32, n: vec3f, v: vec3f, noise: vec2f,
    flow: vec3f, edge: vec3f, center: vec3f, area: vec3f, scale: vec3f, width: vec3f,
    down: vec3f, up: vec3f, mute: vec3f, offset: vec3f, useNoise: vec3f
) -> vec3f {
    let grazing = 1.0 - max(dot(n,v),0.0);
    let facing = dot(n.xz, v.xz) * inverseSqrt(max(dot(n.xz,n.xz), 1e-6));
    let yPos = y - flow * pitch + edge * grazing;
    let d = yPos - center;
    let soft = clamp(area * (facing * 2.0 - 1.0) + (1.0 - facing), scale, vec3f(1.0));
    let amount = (clamp(abs(d) / max(width, vec3f(0.00001)), vec3f(0.0), vec3f(1.0)) - 1.0) * mute + 1.0;
    let above = step(center, yPos);
    let shift = mix(down, up, above) * ((noise.y - noise.x) * (offset * above + useNoise) + noise.x) * amount;
    return clamp((d + soft * width + shift) / max(0.00001 * vec3f(1.0), width * soft * 2.0), vec3f(0.0), vec3f(1.0));
}

fn blendBand(c: vec3f, ramp: vec3f, mask: f32, light: f32, additive: f32) -> vec3f {
    let r = ramp * 2.0 - 1.0;
    let added = r * (mask * light);
    return select(c * (1.0 + mask * r), mix(1.0 - (1.0 - added) * (1.0 - c), added + c, additive), ramp >= vec3f(0.5));
}

export fn hairBands(
    c: vec3f, hm: vec3f, edge: vec2f, direct: f32, mask: vec3f, hidden: vec3f,
    dark: vec3f, bright: vec3f, additive: f32, a: vec3f, b: vec3f, d: vec3f
) -> vec3f {
    let weights = mix(hm.rrr, hm.bbb, mask) * mix(edge.rrr, edge.ggg, hidden);
    let lights = mix(dark, bright, direct);
    let band1 = blendBand(c, a, weights.x, lights.x, additive);
    let band2 = blendBand(band1, b, weights.y, lights.y, additive);
    return blendBand(band2, d, weights.z, lights.z, additive);
}
