// Mip-chain bloom with the same stages as three's UnrealBloomPass in the WebGL reference:
// luminance high pass at half resolution, five progressively smaller Gaussian blurs, then a
// weighted sum of the mips added onto the frame.

export fn highPass(image: texture_2d<f32>, filtering: sampler, st: vec2f, threshold: f32) -> vec4f {
    let c = textureSampleLevel(image, filtering, st, 0.0);
    let v = dot(c.rgb, vec3f(0.299, 0.587, 0.114));
    return c * smoothstep(threshold, threshold + 0.01, v);
}

fn gaussianPdf(x: f32, sigma: f32) -> f32 {
    return 0.39894 * exp(-0.5 * x * x / (sigma * sigma)) / sigma;
}

// step is one destination texel along the blur axis. The kernel radius doubles as sigma.
export fn gaussianBlur(image: texture_2d<f32>, filtering: sampler, st: vec2f, step: vec2f, radius: f32) -> vec4f {
    var weights = gaussianPdf(0.0, radius);
    var sum = textureSampleLevel(image, filtering, st, 0.0) * weights;
    for (var i = 1; i < i32(radius); i++) {
        let x = f32(i);
        let w = gaussianPdf(x, radius);
        sum += (textureSampleLevel(image, filtering, st + step * x, 0.0) +
                textureSampleLevel(image, filtering, st - step * x, 0.0)) * w;
        weights += 2.0 * w;
    }
    return sum / weights;
}

export fn mipSum(m0: texture_2d<f32>, m1: texture_2d<f32>, m2: texture_2d<f32>, m3: texture_2d<f32>,
                 m4: texture_2d<f32>, filtering: sampler, st: vec2f, weights: vec4f, last: f32) -> vec4f {
    return textureSampleLevel(m0, filtering, st, 0.0) * weights.x + textureSampleLevel(m1, filtering, st, 0.0) * weights.y +
        textureSampleLevel(m2, filtering, st, 0.0) * weights.z + textureSampleLevel(m3, filtering, st, 0.0) * weights.w +
        textureSampleLevel(m4, filtering, st, 0.0) * last;
}

// Over a transparent canvas the glow also needs coverage. Its faint tail is dropped from alpha
// so exported PNGs keep a clean transparent background instead of an all-over haze.
export fn composite(pixel: vec4f, glow: vec4f, strength: f32) -> vec4f {
    let coverage = max(glow.a * strength - 0.02, 0.0) * 1.25;
    return vec4f(pixel.rgb + glow.rgb * strength, min(1.0, pixel.a + coverage));
}
