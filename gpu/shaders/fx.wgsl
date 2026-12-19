// Effect-material math for Shorekeeper's butterfly, ported from shaders/props/Shorekeeper/fragmentShader.glsl.
// Texture sampling stays in gpu/src/props.ts; these functions take the sampled values.

// *_UVSwitch is a one-hot selector over the four UV sets. An all-zero selector falls back to uv0.
export fn selectUV(sw: vec4f, uv0: vec2f, uv1: vec2f, uv2: vec2f, uv3: vec2f) -> vec2f {
    let s = sw.x + sw.y + sw.z + sw.w;
    if (s < 0.001) {
        return uv0;
    }
    return (uv0 * sw.x + uv1 * sw.y + uv2 * sw.z + uv3 * sw.w) / s;
}

// The reference's screen coordinates: bottom-left origin, x scaled by the aspect ratio around the centre.
export fn screenCoords(screen: vec2f, aspect: f32) -> vec2f {
    let ndc = vec2f(screen.x * 2.0 - 1.0, 1.0 - screen.y * 2.0);
    return vec2f(ndc.x * 0.5 * aspect + 0.5, ndc.y * 0.5 + 0.5);
}

// *_UV = (tileU, tileV, scrollU, scrollV); rotation is in turns around the texture centre.
export fn transformUV(uv: vec2f, p: vec4f, offset: vec2f, turns: f32, time: f32) -> vec2f {
    let t = uv * p.xy + offset + p.zw * time;
    let a = turns * 6.2831853;
    let c = cos(a);
    let s = sin(a);
    let d = t - 0.5;
    return vec2f(c * d.x - s * d.y, s * d.x + c * d.y) + 0.5;
}

// Push everything brighter than the pivot into HDR. r = (pivot, highlight gain, exponent, unused).
export fn refine(c: vec3f, r: vec4f, strength: f32) -> vec3f {
    let m = max(c.r, max(c.g, c.b));
    let h = pow(clamp((m - r.x) / max(1.0 - r.x, 0.001), 0.0, 1.0), max(r.z, 0.001));
    return c * (1.0 + h * (r.y - 1.0) * strength);
}

// Body layer: the painted wing laid over the plain backing. control = (alpha bias, colour gain, alpha exponent).
export fn layerSecond(col: vec3f, sec: vec4f, tint: vec3f, control: vec4f, gainScale: f32, addSecond: f32) -> vec3f {
    let w = pow(clamp(sec.a + control.x, 0.0, 1.0), max(control.z, 0.001));
    let gain = mix(1.0, 1.0 + (control.y - 1.0) * gainScale, sec.a * sec.a);
    let s = sec.rgb * tint * gain;
    return mix(col, mix(s, col + s, addSecond), w);
}

export fn maskValue(t: vec4f, sw: vec4f, invert: f32, multiply: f32) -> f32 {
    let mk = clamp(dot(t, sw), 0.0, 1.0);
    return clamp(mix(mk, 1.0 - mk, invert) * multiply, 0.0, 1.0);
}

// Returns (alpha factor, glowing burn front), the front being strongest in the middle of the transition.
export fn dissolve(ramp: f32, mask: f32, maskLerp: f32, amount: f32, softness: f32) -> vec2f {
    let x = (amount - mix(ramp, mask, maskLerp)) * softness;
    let edge = smoothstep(0.0, 0.5, x) * (1.0 - smoothstep(0.5, 1.0, x));
    return vec2f(clamp(x, 0.0, 1.0), edge);
}

// MSM_ToonCommon approximation: two-band cel shading, lifted by the emissive term.
export fn toonBody(col: vec3f, n: vec3f, light: vec3f, ramp: vec2f, shadow: vec3f, emissive: f32) -> vec3f {
    let nl = dot(n, normalize(light)) * 0.5 + 0.5;
    let band = smoothstep(ramp.x - ramp.y, ramp.x + ramp.y, nl);
    let lit = col * mix(shadow, vec3f(1.0), band);
    return mix(lit, col, clamp(emissive, 0.0, 1.0)) + col * max(emissive - 1.0, 0.0);
}

// MSM_Unlit glow layer with a Fresnel rim.
export fn glowColor(col: vec3f, emissive: f32, lift: f32, rim: vec3f, nv: f32, range: f32, intensity: f32) -> vec3f {
    let r = pow(1.0 - nv, max(range, 0.001)) * intensity;
    return col * lift + col * emissive + rim * r;
}

// Burn-front colour, a soft shoulder toward 1.25 (cyan cores stay cyan-white), then the prop grade.
export fn finish(c: vec3f, edgeColor: vec3f, edge: f32, exposure: f32, gamma: f32) -> vec3f {
    let x = c + edgeColor * edge;
    let hi = 0.75 + 0.5 * (1.0 - exp(-(max(x, vec3f(0.75)) - 0.75) / 0.5));
    let rolled = select(x, hi, x >= vec3f(0.75));
    return pow(max(rolled * exposure, vec3f(0.0)), vec3f(gamma));
}
