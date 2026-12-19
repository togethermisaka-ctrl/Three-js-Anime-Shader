// Builds assets/samples/toon-sample.glb, a small procedural glTF used to exercise the generic
// material adapter: several metallic-roughness materials, emission, blending, alpha cutout,
// a two-bone skinned mesh and an animation clip. No game assets are involved.
//
//   node scripts/sample.mjs
import { mkdir, writeFile } from "node:fs/promises";
import {
    AnimationClip, Bone, BoxGeometry, Color, CylinderGeometry, DoubleSide, Float32BufferAttribute, Group, Mesh,
    MeshStandardMaterial, Quaternion, QuaternionKeyframeTrack, Skeleton, SkinnedMesh, SphereGeometry, TorusKnotGeometry,
    Uint16BufferAttribute, Vector3,
} from "../gpu/node_modules/three/build/three.module.js";
import { GLTFExporter } from "../gpu/node_modules/three/examples/jsm/exporters/GLTFExporter.js";

class BlobReader {
    async readAsArrayBuffer(blob) {
        this.result = await blob.arrayBuffer();
        this.onloadend();
    }
}

const standard = (name, color, options = {}) => {
    const m = new MeshStandardMaterial({ color: new Color(color), roughness: 0.6, metalness: 0, ...options });
    m.name = name;
    return m;
};

const root = new Group();
root.name = "ToonSample";

const head = new Mesh(new SphereGeometry(0.22, 48, 32), standard("Skin", 0xffe2d6, { roughness: 0.9 }));
head.position.set(0, 1.45, 0);
const hair = new Mesh(new SphereGeometry(0.235, 48, 32, 0, Math.PI * 2, 0, Math.PI * 0.55), standard("Hair", 0xe8728f, { roughness: 0.35 }));
hair.position.copy(head.position);
const body = new Mesh(new CylinderGeometry(0.16, 0.3, 0.75, 40), standard("Dress", 0x6f7bd8, { roughness: 0.8 }));
body.position.set(0, 0.95, 0);
const belt = new Mesh(new TorusKnotGeometry(0.2, 0.025, 160, 12), standard("Gold", 0xf2c46b, { metalness: 1, roughness: 0.25 }));
belt.position.set(0, 0.85, 0);
belt.scale.set(1, 0.25, 1);
const gem = new Mesh(new SphereGeometry(0.05, 24, 16), standard("Gem", 0x2a6cff, { emissive: new Color(0x2a6cff), emissiveIntensity: 1.5 }));
gem.position.set(0, 1.12, 0.2);
const veil = new Mesh(new SphereGeometry(0.34, 40, 24, 0, Math.PI * 2, 0, Math.PI * 0.6),
    standard("Veil", 0xffffff, { transparent: true, opacity: 0.35, side: DoubleSide, depthWrite: false }));
veil.position.set(0, 1.38, -0.02);
const base = new Mesh(new BoxGeometry(0.9, 0.08, 0.9), standard("Plinth", 0x3b3f4a, { roughness: 0.95 }));
base.position.set(0, 0.04, 0);

// A two-bone arm with linear skin weights along its length.
const arm = new CylinderGeometry(0.05, 0.05, 0.6, 16, 12);
arm.translate(0, 0.3, 0);
const indices = [], weights = [];
const p = new Vector3();
for (let i = 0; i < arm.attributes.position.count; i++) {
    p.fromBufferAttribute(arm.attributes.position, i);
    const w = Math.min(1, Math.max(0, (p.y - 0.2) / 0.2));
    indices.push(0, 1, 0, 0);
    weights.push(1 - w, w, 0, 0);
}
arm.setAttribute("skinIndex", new Uint16BufferAttribute(indices, 4));
arm.setAttribute("skinWeight", new Float32BufferAttribute(weights, 4));
const shoulder = new Bone();
shoulder.name = "Shoulder";
const elbow = new Bone();
elbow.name = "Elbow";
elbow.position.y = 0.3;
shoulder.add(elbow);
const limb = new SkinnedMesh(arm, standard("Sleeve", 0xf4f4fb, { roughness: 0.7 }));
limb.name = "Arm";
limb.add(shoulder);
limb.bind(new Skeleton([shoulder, elbow]));
limb.position.set(0.28, 1.2, 0);
limb.rotation.z = Math.PI * 0.85;

root.add(head, hair, body, belt, gem, veil, base, limb);

const q = (x, z) => new Quaternion().setFromAxisAngle(new Vector3(x, 0, z).normalize(), 0.5).toArray();
const clip = new AnimationClip("Wave", 2, [
    new QuaternionKeyframeTrack("Elbow.quaternion", [0, 1, 2], [...q(0, 1), ...q(1, -1), ...q(0, 1)]),
]);

globalThis.FileReader ??= BlobReader;
const glb = await new GLTFExporter().parseAsync(root, { binary: true, animations: [clip] });
await mkdir("assets/samples", { recursive: true });
await writeFile("assets/samples/toon-sample.glb", new Uint8Array(glb));
console.log(`[sample] assets/samples/toon-sample.glb · ${(glb.byteLength / 1024).toFixed(0)} KiB`);
