import { MathUtils } from "three";
import { config } from "./config/config.js";
import { updatePalette } from "./helpers/helpers.js";
import { updateDepthUniforms } from "./helpers/depth-passes.js";
import { updateEyeOverlay } from "./helpers/see-through-bangs.js";
import { seekProps, updateProps } from "./helpers/prop-system.js";
import { updateHeadUniforms, updateTimeUniforms } from "./utils/three-utils.js";

// Deterministic frames for tests/compare.mjs. Enabled with ?capture, never in normal use.
// The light angle follows the WebGPU workbench: 0° lights the model from the camera side,
// and angles increase counterclockwise when seen from above.
export function installCapture(viewer) {
    document.documentElement.dataset.capture = "";
    window.__capture = async ({ angle = 22, palette = 1, time = 10, glow = true } = {}) => {
        const v = viewer;
        // Loading flags clear before playAnim has fetched its clips, so also wait for the clips
        // the profile plays and for onModelReady (props attached, mesh shown).
        const ready = () => {
            if (v.isSmthLoading || !v.composer || !v.mesh?.visible) return false;
            const { startAnim, hairAnimSource } = v.activeChar;
            const cache = v.clipCache ?? {};
            if (startAnim && !cache[v.charOrOutfit]) return false;
            if (hairAnimSource && hairAnimSource !== "body" && !cache[`${v.charOrOutfit}Hair`]) return false;
            return !(startAnim || hairAnimSource) || !!v.mixer;
        };
        while (!ready()) await new Promise(r => setTimeout(r, 50));
        v.capture = true;
        v.bloomPass.enabled = glow;
        v.paletteIndex = palette;
        updatePalette(config.PALETTES[palette], v.mesh.material, v.outlineMesh.material, v.eyeOverlayMesh.material);

        const target = v.dirLight.target.position;
        const theta = Math.PI / 2 - MathUtils.degToRad(angle);
        v.dirLight.position.set(target.x + Math.cos(theta) * config.DIR_LIGHT_RADIUS, target.y,
            target.z + Math.sin(theta) * config.DIR_LIGHT_RADIUS);

        // First frame of the clip, eyes open and the head in its rest pose.
        v.mixer?.setTime(0);
        seekProps(0);
        v.inf[v.dict.E_Close] = 0;
        for (const key of ["Pupil_L", "Pupil_R", "Pupil_Up", "Pupil_Down"]) v.inf[v.dict[key]] = 0;
        v.headBone.rotation[v.activeChar.headRotAxis] = 0;
        v.headBone.rotation[v.activeChar.headRotAxisUpDown] = v.activeChar.headOffsetY;
        updateTimeUniforms(time, v.mesh.material);

        v.scene.updateMatrixWorld(true);
        v.mesh.skeleton.update();
        updateHeadUniforms(v);
        updateDepthUniforms(v.charOrOutfit, v.mesh, v.composer.readBuffer, v.cam, v.skin.folder,
            v.renderTargetLookup, {
                "": v.depthTarget, bangs: v.bangsDepthTarget,
                ...(v.activeChar.uniforms?.Bangs?.upDepth ? { up: v.upDepthTarget } : {}),
            }, v.outlineMesh, v.renderer, v.scene);
        if (config.SEE_THROUGH_BANGS)
            updateEyeOverlay(v.dirLight, v.renderer, v.eyeRenderTarget, v.cam, v.headBone, v.activeChar, v.mesh.material);
        updateProps(0, time);
        v.composer.render();
        // Read back in the same task, before the drawing buffer is presented and cleared.
        return v.canvas.toDataURL("image/png");
    };
}
