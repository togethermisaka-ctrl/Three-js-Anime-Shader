import { MeshoptEncoder } from "meshoptimizer/encoder";

const extension = "EXT_meshopt_compression";

// This GLTFExporter writes one buffer per accessor. Compress geometry in place
// before it joins the buffers into a GLB. Animation and skin data stay untouched.
export function compressGeometry(writer) {
    return {
        afterParse() {
            const { json, buffers } = writer;
            const accessors = new Map(json.accessors.map(a => [a.bufferView, a]));
            if (buffers.length !== json.bufferViews.length || json.buffers.length !== 1)
                throw new Error("Unexpected GLB writer layout");
            let packed = 0, unpacked = 0;
            for (const [i, view] of json.bufferViews.entries()) {
                if (view.target) {
                    const { count, componentType } = accessors.get(i);
                    const mode = view.target === 34963 ? "INDICES" : "ATTRIBUTES";
                    const byteStride = mode === "INDICES" ? (componentType === 5125 ? 4 : 2) : view.byteStride;
                    const source = new Uint8Array(buffers[i], 0, count * byteStride);
                    // INDICES preserves the exact vertex order within each triangle.
                    const bytes = MeshoptEncoder.encodeGltfBuffer(source, count, byteStride, mode);
                    const padded = new Uint8Array((bytes.length + 3) & ~3);
                    padded.set(bytes);
                    buffers[i] = padded.buffer;
                    view.extensions = { [extension]: {
                        buffer: 0, byteOffset: packed, byteLength: bytes.length, byteStride, count, mode,
                    } };
                    view.buffer = 1;
                    view.byteOffset = unpacked;
                    view.byteLength = source.byteLength;
                    unpacked += (source.byteLength + 3) & ~3;
                } else {
                    view.byteOffset = packed;
                }
                packed += buffers[i].byteLength;
            }
            // The required extension describes a virtual, URI-less fallback buffer.
            json.buffers.push({ byteLength: unpacked, extensions: { [extension]: { fallback: true } } });
            writer.extensionsUsed[extension] = writer.extensionsRequired[extension] = true;
        },
    };
}

export const ready = MeshoptEncoder.ready;
