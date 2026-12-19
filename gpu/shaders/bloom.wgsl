// Separable five-tap Gaussian using bilinear taps, run at reduced resolution.
export fn bloomBlur(image: texture_2d<f32>, filtering: sampler, st: vec2f, axis: vec2f, extract: f32) -> vec4f {
    let d = axis / vec2f(textureDimensions(image));
    var sum = textureSampleLevel(image, filtering, st, 0.0) * 0.227027;
    sum += textureSampleLevel(image, filtering, st + 1.384615 * d, 0.0) * 0.316216;
    sum += textureSampleLevel(image, filtering, st - 1.384615 * d, 0.0) * 0.316216;
    sum += textureSampleLevel(image, filtering, st + 3.230769 * d, 0.0) * 0.070270;
    sum += textureSampleLevel(image, filtering, st - 3.230769 * d, 0.0) * 0.070270;
    let luminance = dot(sum.rgb, vec3f(0.299, 0.587, 0.114));
    return sum * mix(1.0, smoothstep(0.42, 0.55, luminance), extract);
}

export fn composite(pixel: vec4f, glow: vec4f, strength: f32) -> vec4f {
    return vec4f(pixel.rgb + glow.rgb * strength, min(1.0, pixel.a + glow.a * strength));
}
