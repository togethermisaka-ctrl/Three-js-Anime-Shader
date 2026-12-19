// Iris parallax projects the view direction into the mesh tangent frame.
export fn eyeCoords(st: vec2f, v: vec3f, t: vec3f, b: vec3f, mask: f32, amount: f32) -> vec2f {
    return st - vec2f(dot(v, t), dot(v, b)) * amount * (1.0 - mask);
}

// Premultiplied contribution of the iris or eyebrow behind the fringe.
export fn eyeOverlay(rgb: vec3f, mask: f32, brow: f32, iris: f32) -> vec4f {
    let alpha = select(brow * 0.48 + (mask - brow) * 0.37, 0.14 + iris * 0.18, iris >= 0.0);
    return vec4f(rgb * alpha, alpha);
}
