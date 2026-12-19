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
