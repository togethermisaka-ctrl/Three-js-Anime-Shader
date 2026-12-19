import { BufferAttribute, BufferGeometry, Vector3 } from "three";
import { computeMikkTSpaceTangents } from "./BufferGeometryUtils.js";

// A 204 response is "ok" but an empty buffer breaks parallax and normal mapping.
export function validTangents(buffer, vertexCount) {
    if (!buffer || !vertexCount || buffer.byteLength !== vertexCount * 4 * Float32Array.BYTES_PER_ELEMENT)
        return false;
    const values = new Float32Array(buffer);
    for (let i = 0; i < values.length; i += 4) {
        const lengthSq = values[i] ** 2 + values[i + 1] ** 2 + values[i + 2] ** 2;
        if (!Number.isFinite(lengthSq) || Math.abs(values[i + 3]) !== 1) return false;
    }
    return true;
}

// Keep authored smooth normals. Recompute only the missing ones from adjacent faces.
function repairNormals(geometry) {
    const { position, normal } = geometry.attributes;
    const n = new Vector3();
    let generated;
    for (let i = 0; i < normal.count; i++) {
        const length = n.fromBufferAttribute(normal, i).lengthSq();
        if (Number.isFinite(length) && length > 1e-8) continue;
        if (!generated) {
            const temp = new BufferGeometry().setAttribute("position", position).setIndex(geometry.index);
            temp.computeVertexNormals();
            generated = temp.attributes.normal;
        }
        n.fromBufferAttribute(generated, i);
        if (!(n.lengthSq() > 1e-8)) n.set(0, 0, 1);
        normal.setXYZ(i, n.x, n.y, n.z);
    }
}

export async function ensureTangents(geometry, buffer, label) {
    repairNormals(geometry);
    if (validTangents(buffer, geometry.attributes.position.count)) {
        geometry.setAttribute("tangent", new BufferAttribute(new Float32Array(buffer), 4));
    } else {
        console.warn(`Missing or invalid tangents for ${label}. Regenerating with MikkTSpace.`);
        const mikk = await import("three/examples/jsm/libs/mikktspace.module.js");
        await mikk.ready;
        const uv = geometry.hasAttribute("uv3") ? "uv3" : "uv";
        computeMikkTSpaceTangents(geometry, mikk, uv, false);
    }

    // Degenerate UV triangles can give a zero or parallel tangent even after
    // MikkTSpace. A zero cross product makes the tangent-space bitangent undefined.
    const { tangent, normal } = geometry.attributes;
    const t = new Vector3(), n = new Vector3(), b = new Vector3();
    for (let i = 0; i < tangent.count; i++) {
        n.fromBufferAttribute(normal, i);
        t.fromBufferAttribute(tangent, i);
        const length = b.crossVectors(n, t).lengthSq();
        if (Number.isFinite(length) && length > 1e-8) continue;
        if (Math.abs(n.x) < 0.9) t.set(1, 0, 0);
        else t.set(0, 1, 0);
        t.cross(n).normalize();
        tangent.setXYZ(i, t.x, t.y, t.z);
    }
}
