export fn starField(rgb: vec3f, noise: vec3f, spark: f32, mask: f32, facing: f32, red: f32) -> vec3f {
    let tint = vec3f(1.0, 0.0, 0.18) * (facing * facing * 0.81636 * red);
    let stars = noise + tint + vec3f(0.108, 0.386, 1.0) * spark;
    return mix(rgb, rgb + stars, step(0.5, mask));
}

export fn hairSparkle(rgb: vec3f, red: f32, opacity: f32, spark: f32) -> vec3f {
    return rgb + pow(spark, 0.2) * step(0.15, red * opacity);
}
