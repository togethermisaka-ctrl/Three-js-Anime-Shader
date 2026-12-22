// Parallax occlusion for the glass panel. Blue encodes the depth of the heart.
export fn heartCoords(st: vec2f, viewTS: vec3f, heights: texture_2d<f32>, filtering: sampler) -> vec2f {
    let layers = 16;
    let delta = viewTS.xy / max(viewTS.z, 0.0001) * (0.09238 / f32(layers));
    let stepSize = 1.0 / f32(layers);
    var coords = st;
    var depth = 0.0;
    for (var i = 0; i < layers; i++) {
        if (textureSampleLevel(heights, filtering, coords, 0.0).b < depth) { break; }
        coords -= delta;
        depth += stepSize;
    }
    let current = textureSampleLevel(heights, filtering, coords, 0.0).b - depth;
    let previous = textureSampleLevel(heights, filtering, coords + delta, 0.0).b - depth + stepSize;
    let weight = clamp(-current / max(previous - current, 0.00001), 0.0, 1.0);
    return coords + delta * weight;
}

export fn heartColor(rgb: vec3f, st: vec2f, layoutUV: vec2f, viewTS: vec3f) -> vec3f {
    let inside = all(layoutUV >= vec2f(0.625, 0.492)) && all(layoutUV < vec2f(0.95, 0.825));
    let heart = rgb * 0.8;
    let grazing = 1.0 - clamp(viewTS.z, 0.0, 1.0);
    let glass = mix(heart, vec3f(0.4, 0.93, 1.0), 0.12 + grazing * grazing * 0.2);
    let sheen = dot(st * 20.0 + viewTS.xy * 2.5, vec2f(0.819, 0.574));
    let pane = mix(glass, vec3f(1.0), smoothstep(0.2, 1.0, sin(sheen)) * 0.12);
    return select(rgb * 0.9, mix(heart, pane, 0.7), inside);
}
