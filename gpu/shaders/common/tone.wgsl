// Gran Turismo curve with the same constants as the WebGL reference.
export fn gtCurve(linearRgb: vec3f) -> vec3f {
    let x = max(linearRgb, vec3f(0.0));
    let shoulder = 1.0 - 0.468 * exp(-2.13675 * (x - 0.532));
    let toe = 0.22 * pow(x * 4.54545, vec3f(1.33));
    let mid = mix(toe, x, smoothstep(vec3f(0.0), vec3f(0.22), x));
    return select(mid, shoulder, x >= vec3f(0.62));
}

export fn chroma(rgb: vec3f, amount: f32) -> vec3f {
    return mix(vec3f(dot(rgb, vec3f(0.2126, 0.7152, 0.0722))), rgb, amount);
}
