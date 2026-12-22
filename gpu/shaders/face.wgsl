// The two halves of the head turn are encoded in the red and alpha channels.
export fn faceCoords(st: vec2f, side: f32) -> vec2f {
    return vec2f(select(1.0 - st.x, st.x, side >= 0.0), st.y);
}

export fn faceShade(sdf: vec2f, side: f32, forward: f32, width: f32) -> f32 {
    // A slight lateral bias keeps the nose shadow visible under frontal lighting.
    let direction = normalize(vec2f(max(abs(side), 0.05), forward));
    let angle = acos(clamp(direction.y, -1.0, 1.0)) * 0.63661977;
    let blend = smoothstep(0.88, 1.12, angle);
    let phase = mix(min(angle, 1.0), max(angle - 1.0, 0.0), blend);
    let threshold = mix(-width, 1.0 + width, phase);
    return smoothstep(threshold - width, threshold + width, mix(sdf.r, sdf.g, blend));
}
