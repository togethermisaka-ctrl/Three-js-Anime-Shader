// Side of the face that receives light. Only the screen-plane part of the light counts,
// as in the WebGL reference, so a light near the camera keeps the whole face lit.
fn rightDotLight(n: vec3f, l: vec3f) -> f32 {
    let right = vec3f(n.z, 0.0, -n.x) * inverseSqrt(max(n.x * n.x + n.z * n.z, 1e-6));
    return clamp(dot(right.xy, l.xy), -1.0, 1.0);
}

export fn faceCoords(st: vec2f, n: vec3f, l: vec3f) -> vec2f {
    return vec2f(select(1.0 - st.x, st.x, rightDotLight(n, l) >= 0.0), st.y);
}

export fn faceShade(sdf: f32, n: vec3f, l: vec3f, width: f32) -> f32 {
    let angle = 1.0 - acos(abs(rightDotLight(n, l))) * 0.63661977;
    return smoothstep(angle - width, angle + width, sdf);
}

export fn eyeCoords(st: vec2f, v: vec3f, t: vec3f, b: vec3f, mask: f32, amount: f32) -> vec2f {
    return st - vec2f(dot(v, t), dot(v, b)) * amount * (1.0 - mask);
}

export fn eyeOverlay(rgb: vec3f, mask: f32, brow: f32, iris: f32) -> vec4f {
    let alpha = select(brow * 0.48 + (mask - brow) * 0.37, 0.14 + iris * 0.18, iris >= 0.0);
    return vec4f(rgb * alpha, alpha);
}
