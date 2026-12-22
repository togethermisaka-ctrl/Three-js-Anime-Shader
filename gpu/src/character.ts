import { AnimationMixer, MathUtils, SkinnedMesh, Vector3, type Object3D } from "three/webgpu";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { asset, type Profile } from "./catalog";
import { makeMaterials } from "./materials";
import { loadProps, type Props } from "./props";
import { Textures } from "./textures";
import type { Targets } from "./targets";
import type { Uniforms } from "./uniforms";

/** Render passes, in drawing order. Each depends only on attachments written before it. */
export type Pass = "depth" | "bangs" | "hat" | "eyes" | "color";

/** What the studio needs from a loaded model, whether from the catalog or a generic glTF file. */
export interface Character {
    root: Object3D;
    /** Passes this model draws besides depth and color. */
    passes: Set<Pass>;
    cameraPosition: Vector3;
    referencePosition: Vector3;
    target: Vector3;
    distance: number;
    /** Fit a generic asset in the current viewport without changing the user's orbit. */
    fitZoom?(aspect: number): number;
    /** View depth where outlines have their base width. */
    outlineBaseline: number;
    triangles: number;
    materialCount: number;
    clips: number;
    /** Advance animation; returns the visibility of the eyes through the bangs. */
    update(dt: number, camera: Vector3): number;
    reset(): void;
    choose(pass: Pass, showLines?: boolean): void;
    dispose(): void;
}

export async function loadCharacter(profile: Profile, targets: Targets, u: Uniforms, signal: AbortSignal): Promise<Character> {
    const maps = new Textures();
    const response = await fetch(asset("gpu/" + profile.model + ".glb"), { signal });
    if (!response.ok || response.status === 204) throw new Error(`模型读取失败 · HTTP ${response.status}`);
    const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(await response.arrayBuffer(), "");
    const root = gltf.scene;
    const mesh = root.getObjectByProperty("type", "SkinnedMesh") as SkinnedMesh;
    if (!mesh?.isSkinnedMesh) throw new Error("模型缺少蒙皮网格");
    const { geometry, skeleton } = mesh;
    const { distance, groups } = mesh.userData;
    if (!Array.isArray(groups) || !Number.isFinite(distance) ||
        geometry.attributes.tangent?.count !== geometry.attributes.position.count)
        throw new Error("模型数据无效，请重新运行 npm run assets:gpu");
    geometry.clearGroups();
    for (const [start, count, slot] of groups) geometry.addGroup(start, count, slot);
    const bone = (name: string, alternate: string) => skeleton.getBoneByName(name) ?? skeleton.getBoneByName(alternate);
    const head = bone("Bip001Head", "頭");
    const neck = bone("Bip001Neck", "首");
    if (!head || !neck) throw new Error("模型缺少头部骨骼");

    const mixer = new AnimationMixer(root);
    for (const clip of gltf.animations) mixer.clipAction(clip).play();
    mixer.update(0);
    head.quaternion.identity();
    head.rotation[profile.headAxis] = profile.headOffset;
    root.updateMatrixWorld(true);
    const anchor = neck.getWorldPosition(new Vector3());
    const target = anchor.clone().add(profile.target);
    // The reference framing matches the WebGL viewer, which uses the whole window.
    const referencePosition = new Vector3(anchor.x, anchor.y, distance).add(profile.camOffset);
    // Leave room around the hair and headwear when the canvas is embedded in the studio.
    const cameraPosition = new Vector3().lerpVectors(target, referencePosition, profile.framing);
    const direction = new Vector3();

    const materials = makeMaterials(profile, maps, targets, u, geometry.hasAttribute("color"));
    if (!Array.isArray(mesh.material)) mesh.material.dispose();
    mesh.material = materials.color;
    mesh.frustumCulled = false;
    const lines = mesh.clone(false);
    lines.morphTargetInfluences = mesh.morphTargetInfluences;
    lines.material = materials.outline;
    lines.renderOrder = 1;
    mesh.parent!.add(lines);

    let props: Props | undefined;
    function dispose() {
        props?.dispose();
        mixer.stopAllAction();
        mixer.uncacheRoot(root);
        root.removeFromParent();
        materials.dispose();
        geometry.dispose();
        skeleton.dispose();
        maps.dispose();
    }

    try {
        if (profile.props?.length) props = await loadProps(profile.props, skeleton, maps, u, signal);
        await maps.ready();
        signal.throwIfAborted();
    } catch (error) {
        dispose();
        throw error;
    }

    return {
        root, cameraPosition, referencePosition, target,
        passes: new Set<Pass>(["bangs", "eyes", ...(profile.headwear ? ["hat" as const] : [])]),
        materialCount: profile.materials.length,
        triangles: (geometry.index?.count ?? geometry.attributes.position.count) / 3,
        distance: cameraPosition.distanceTo(target),
        // WebGL: half the depth of the mesh origin seen from its initial (reference) camera.
        outlineBaseline: 0.5 * mesh.getWorldPosition(new Vector3()).sub(referencePosition)
            .dot(target.clone().sub(referencePosition).normalize()),
        clips: gltf.animations.length,
        update(dt: number, camera: Vector3) {
            if (dt) mixer.update(dt);
            props?.update(dt);
            root.updateMatrixWorld(true);
            u.headRight.value.setFromMatrixColumn(head.matrixWorld, "xyz".indexOf(profile.headAxis)).normalize();
            u.headForward.value.setFromMatrixColumn(head.matrixWorld, "xyz".indexOf(profile.forward)).normalize();
            head.worldToLocal(direction.copy(camera)).normalize();
            // Matches the WebGL viewer: fade out when the head turns away or the camera looks from above.
            return MathUtils.smoothstep(direction[profile.forward], 0.24, 0.85) *
                (1 - MathUtils.smoothstep(direction[profile.headSide], 0.15, 0.55));
        },
        /** Return to the first frame of the clips. */
        reset() {
            mixer.setTime(0);
            props?.reset();
            head.quaternion.identity();
            head.rotation[profile.headAxis] = profile.headOffset;
        },
        choose(pass: Pass, showLines = false) {
            mesh.material = materials[pass];
            props?.show(pass === "color");
            lines.visible = showLines;
        },
        dispose,
    };
}
