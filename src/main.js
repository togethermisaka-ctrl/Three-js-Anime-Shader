import vertexShader from "../shaders/vertexShader.glsl?raw";
import fragmentShader from "../shaders/fragmentShader.glsl?raw";
import aemeathFx from "../shaders/aemeath_fx.glsl?raw";
import * as THREE from "three";
import { config } from "./config/config.js";
import { chars } from "./config/chars.js";
import { FBXLoader } from "./three/FBXLoader.js";
import { AudioUtils, fullscreen } from "./utils/web-utils.js";
import {
    setupThree,
    loadOrComputeTangents,
    onWindowResize,
    updateTimeUniforms,
    updateHeadUniforms,
    isFacingCam,
} from "./utils/three-utils.js";
import { ApplyMats } from "./helpers/ApplyMats.js";
import {
    afterModelVisible,
    onModelReady,
    postprocessing,
    updatePalette,
    handleTextureOnlyOutfits,
    switchMat,
    playVoiceline,
    setColorGrading,
} from "./helpers/helpers.js";
import { setupDepthTarget, updateDepthUniforms } from "./helpers/depth-passes.js";
import { setOutlineBaseDistance, createOutlineClone } from "./helpers/outlines.js";
import { playAnim } from "./helpers/play-anim.js";
import { resetProps, setPropsColorGrading, updateProps } from "./helpers/prop-system.js";
import {
    syncEyeDirLight,
    syncEyeAmbientLight,
    setupEyeOverlay,
    createEyeOverlayClone,
    updateEyeOverlay,
} from "./helpers/see-through-bangs.js";
import { setVoiceCallback, customToggleLayers, toggleLayers } from "./helpers/toggle-layers.js";
import { installCapture } from "./capture.js";
document.body.style.setProperty("--spinner", Math.max(1.13, (1.13 / 1358) * window.innerWidth));
export const viewer = {
    FOLLOW_MOUSE_LERP: 0.15,
    EYE_MAX_X: 0.5,
    EYE_MAX_Y: 0.333,
    HEAD_MAX_X: THREE.MathUtils.degToRad(45),
    HEAD_MAX_Y: THREE.MathUtils.degToRad(15),
    LOADING_FPS_CAP: 3,
    BLINK_DUR: 0.133,
    loadingScreen: null,
    loadingInterval: null,
    isFullyVisible: false,
    beginLoadingScreen() {
        this.loadingScreen = document.getElementById("loading-screen");
        const label = this.loadingScreen.querySelector(".loading-text"),
            first = label.querySelector("#loading-1"),
            second = label.querySelector("#loading-2");
        this.loadingInterval = setInterval(() => {
            label.classList.add("animate");
            setTimeout(() => {
                label.classList.remove("animate");
                [first.innerText, second.innerText] = [second.innerText, first.innerText];
                first.classList.toggle("dot");
            }, 400);
        }, 5e3);
    },
    hideLoadingScreen() {
        clearInterval(this.loadingInterval);
        this.loadingInterval = null;
        setTimeout(() => {
            this.loadingScreen.classList.add("done-loading");
            document.querySelector("#tap-me img").classList.add("shake");
            document.addEventListener(
                "click",
                () => {
                    this.isFullyVisible = true;
                    this.bgm.play();
                    document.getElementById("tap-me").classList.add("tapped");
                    this.MouseDownActions.requestVoiceline(true, "intro");
                },
                {
                    once: true,
                },
            );
        }, 1e3);
    },
    isSmthLoading: false,
    charOrOutfit: "",
    initialSkin: null,
    updateGpuLink() {
        document.getElementById("open-webgpu").href = "./gpu/?char=" + encodeURIComponent(this.skin.folder);
    },
    existingModels: {},
    activeChar: {},
    skin: [],
    charSelect: null,
    bgm: null,
    async updatePageForChar(nextCharacter = "", skin = null) {
        this.isSmthLoading = true;
        resetProps();
        if (nextCharacter) {
            if (!this.existingModels[this.charOrOutfit]) {
                const { mesh, outlineMesh, eyeOverlayMesh, hitbox } = this;
                this.existingModels[this.charOrOutfit] = { mesh, outlineMesh, eyeOverlayMesh, hitbox };
            }
            this.charOrOutfit = nextCharacter;
        } else {
            const params = new URLSearchParams(location.search);
            const requested =
                params.get("character") || params.get("char") || location.hostname.split(".")[0];
            const matches = (name) => name.toLowerCase() === requested.toLowerCase();
            this.charOrOutfit = Object.keys(chars).find((name) =>
                matches(name) || Object.keys(chars[name].skins).some(matches)) ?? "Denia";
            this.initialSkin = Object.keys(chars[this.charOrOutfit].skins).find(matches);
        }
        this.activeChar = chars[this.charOrOutfit];
        this.skin = skin || {
            folder: this.charOrOutfit,
            texPrefix: this.activeChar.texPrefix,
        };
        this.updateGpuLink();
        const character = this.charOrOutfit.split("_")[0];
        if (!nextCharacter) {
            document.body.setAttribute("data-char", this.charOrOutfit);
            const icon = document.querySelector('link[rel="icon"]');
            icon.href = icon.href.replace("Denia", character);
            const splash = document.querySelector("#tap-me img");
            for (const key of ["src", "alt"]) {
                splash[key] = splash[key].replace("Denia", character);
                if (character === "Shorekeeper") splash[key] = splash[key].replace("Chibi", "Cube");
            }
            document.querySelector("#tap-me span").innerText = this.activeChar.msg;
            this.charSelect = document.querySelector("#switch-char select");
            this.charSelect.value = character;
            const outfit = document.querySelector("#switch-outfit ." + character.toLowerCase());
            if (outfit) outfit.value = this.initialSkin ?? this.charOrOutfit;
            this.bgm = document.querySelector(".bgm." + this.activeChar.bgmClass);
            this.bgm.volume = Number(this.bgm.dataset.vol);
            return;
        }
        this.mesh.visible =
            this.outlineMesh.visible =
            this.eyeOverlayMesh.visible =
            this.hitbox.visible =
                false;
        if (!(await this.showExistingModel())) {
            await this.setupModel(true);
            await afterModelVisible(this);
        }
        document.body.setAttribute("data-char", this.charOrOutfit);
        const previousTrack = this.bgm;
        this.bgm = document.querySelector(".bgm." + this.activeChar.bgmClass);
        if (this.bgm !== previousTrack) {
            this.bgm.volume = Number(this.bgm.dataset.vol);
            if (!previousTrack.paused) await AudioUtils.crossfade(previousTrack, this.bgm);
        }
    },
    fbxLoader: new FBXLoader(),
    mesh: null,
    outlineMesh: {
        material: [],
    },
    eyeOverlayMesh: {
        material: [],
    },
    positionLightAndCam() {
        const neck = (
            this.mesh.skeleton.getBoneByName("Bip001Neck") || this.mesh.skeleton.getBoneByName("首")
        ).getWorldPosition(new THREE.Vector3());
        this.dirLight.position.set(neck.x, neck.y, neck.z + config.DIR_LIGHT_RADIUS);
        this.dirLight.target.position.copy(neck);
        if (!this.dirLight.target.parent) {
            this.scene.add(this.dirLight.target);
        }
        if (config.SEE_THROUGH_BANGS) {
            syncEyeDirLight(this.dirLight);
        }
        this.cam.position.x = neck.x;
        this.cam.position.y = neck.y;
        this.cam.position.add(this.activeChar.camOffset);
        this.controls.target.copy(neck);
        this.controls.target.add(this.activeChar.controlsOffset);
        this.controls.update();
    },
    async setupModel(switching = false) {
        const model = await new Promise((resolve, reject) => {
            this.fbxLoader.load(
                config.MODELS_PATH + this.charOrOutfit + ".fbx",
                resolve,
                null,
                reject,
                ["Pupil_Up", "Pupil_Down", "Pupil_R", "Pupil_L", "E_Close"],
                this.activeChar.isMmd ? ["color"] : [],
            );
        });
        this.mesh = model.getObjectByProperty("type", "SkinnedMesh");
        await loadOrComputeTangents(config.MODELS_PATH + "tangents/" + this.charOrOutfit + ".bin", this.mesh);
        const bounds = new THREE.Box3().setFromObject(model);
        this.cam.position.z =
            bounds.getSize(new THREE.Vector3())[this.activeChar.camDistAxis] * this.activeChar.camDistMult;
        await playAnim(this);
        this.positionLightAndCam();
        setOutlineBaseDistance(this.cam, this.mesh, this.activeChar.camDistMult, config.DEFAULT_UNIFORMS);
        await this.materialApplier.applyMats();
        this.mesh.visible = false;
        this.scene.add(model);
        if (config.ENABLE_OUTLINES) {
            await createOutlineClone(this);
        }
        if (config.SEE_THROUGH_BANGS) {
            await createEyeOverlayClone(this);
        }
        if (switching) {
            this.setupMouseFollow.updateMeshProperties();
        }
        await onModelReady(this);
    },
    async showExistingModel() {
        const cached = this.existingModels[this.charOrOutfit];
        if (!cached) return false;
        let root;
        Object.assign(this, cached);
        this.mesh.traverseAncestors((a) => (root = "Group" === a.type ? a : root));
        const bounds = new THREE.Box3().setFromObject(root);
        this.cam.position.z =
            bounds.getSize(new THREE.Vector3())[this.activeChar.camDistAxis] * this.activeChar.camDistMult;
        await this.materialApplier.applyMats();
        await playAnim(this);
        this.positionLightAndCam();
        this.setupMouseFollow.updateMeshProperties();
        this.inf[this.dict.E_Close] = 0;
        for (const a of ["_L", "_R", "_Up", "_Down"]) this.inf[this.dict["Pupil".concat(a)]] = 0;
        updatePalette(
            config.PALETTES[this.paletteIndex],
            this.mesh.material,
            this.outlineMesh.material,
            this.eyeOverlayMesh.material,
        );
        await onModelReady(this);
        return true;
    },
    hasInteracted: false,
    materialApplier: null,
    renderTargetLookup: {},
    vertexShader: "",
    fragmentShader: "",
    useThreeMat: false,
    async init() {
        this.beginLoadingScreen();
        document.addEventListener("click", () => (this.hasInteracted = true), {
            once: true,
        });
        setupDepthTarget(this);
        setupDepthTarget(this, "bangsDepthTarget");
        config.DEFAULT_UNIFORMS.depthTex.value = this.depthTarget.depthTexture;
        this.materialApplier = ApplyMats(this);
        await this.updatePageForChar();
        setupThree(
            this,
            Math.max(window.devicePixelRatio * config.DPR_MULT, 1),
            [document.querySelector(".menu"), "afterend"],
            [config.FOV, 20, 400, 100, 1e3],
            this.useThreeMat ? 1 : config.DIR_LIGHT_INTENSITY,
            10,
        );
        if (config.SEE_THROUGH_BANGS) {
            setupEyeOverlay(this);
        }
        this.renderTargetLookup = {
            depthTex: this.depthTarget.depthTexture,
            eyesOverlay: this.eyeRenderTarget?.texture,
        };
        const defines = ["USE_SCREEN_SPACE_RIM", "SEE_THROUGH_BANGS"]
            .filter((name) => config[name])
            .map((name) => "#define " + name + "\n")
            .join("");
        this.vertexShader = vertexShader;
        this.fragmentShader = defines + fragmentShader;
        THREE.ShaderChunk.aemeath_fx = aemeathFx;
        await this.setupModel();
        if (this.initialSkin) {
            await handleTextureOnlyOutfits(this, this.charOrOutfit, this.initialSkin, document.body, "switch-outfit-loading");
            this.updateGpuLink();
        }
        postprocessing(this);
        this.renderer.compile(this.scene, this.cam);
        this.addEventListeners();
        this.animate = this.animate.bind(this);
        this.animate();
        this.hideLoadingScreen();
        await afterModelVisible(this);
    },
    isMouseDown: false,
    mx: null,
    my: null,
    lerpedMx: null,
    lerpedMy: null,
    isMouseOnChar: false,
    prevMx: null,
    prevMy: null,
    dontFollowTouch: false,
    addEventListeners() {
        const changeOutfit = async (s) => {
            if (
                !(await handleTextureOnlyOutfits(
                    this,
                    this.charOrOutfit,
                    s,
                    document.body,
                    "switch-outfit-loading",
                ))
            ) {
                if (!this.existingModels[s]) {
                    document.body.classList.add("switch-outfit-loading");
                }
                await this.updatePageForChar(s);
                document.body.classList.remove("switch-outfit-loading");
            }
            this.updateGpuLink();
        };
        document
            .querySelectorAll("#switch-outfit select")
            .forEach((s) => s.addEventListener("change", (a) => changeOutfit(a.target.value)));
        this.charSelect.addEventListener("change", async (event) => {
            const character = event.target.value;
            const outfit =
                document.querySelector("#switch-outfit ." + character.toLowerCase())?.value || character;
            document.body.classList.add("switch-char-loading");
            try {
                if (/-\d+$/.test(outfit)) {
                    await this.updatePageForChar(character, {
                        folder: outfit,
                        texPrefix: chars[character].skins[outfit].texPrefix,
                    });
                } else {
                    await this.updatePageForChar(outfit);
                }
            } finally {
                document.body.classList.remove("switch-char-loading");
            }
        });
        this.MouseDownActions();
        this.setupMouseFollow();
        document.addEventListener(
            "touchstart",
            () => {
                this.FOLLOW_MOUSE_LERP *= 0.5;
                window.removeEventListener("mousemove", this.updateMouse);
            },
            {
                once: true,
            },
        );
        document.addEventListener(
            "touchstart",
            () => ([this.prevMx, this.prevMy, this.dontFollowTouch] = [this.mx, this.my, false]),
        );
        document.addEventListener("touchmove", () => (this.dontFollowTouch = true));
        document.addEventListener("touchend", (s) => this.dontFollowTouch || this.updateMouse(s));
        let resumeMusic = false;
        document.addEventListener("visibilitychange", () => {
            if ("visible" !== document.visibilityState) {
                if (this.bgm && !this.bgm.paused) {
                    this.bgm.pause();
                    resumeMusic = true;
                } else {
                    resumeMusic = false;
                }
            } else {
                if (resumeMusic) {
                    this.bgm.play();
                }
            }
        });
        window.addEventListener("keydown", (s) => {
            if ((s.ctrlKey || s.metaKey) && s.altKey && s.code === "KeyD") {
                this.dirLightHelper.visible = !this.dirLightHelper.visible;
            }
        });
        window.addEventListener("resize", () => {
            onWindowResize(
                this.cam,
                this.renderer,
                Math.max(window.devicePixelRatio * config.DPR_MULT, 1),
                [this.eyeRenderTarget].filter(Boolean),
                this.composer,
            );
            this.videoBgWrapper.style.width = window.innerWidth > window.innerHeight ? "100%" : "auto";
            this.videoBgWrapper.style.height = window.innerWidth > window.innerHeight ? "auto" : "100%";
        });
    },
    MouseDownActions() {
        const start = {};
        let listening = false,
            dragged = false,
            resumeMusic = false,
            restoreCamera = false;
        const onMouseUp = (m) => {
            if (m.button === 0) {
                this.isMouseDown = false;
                dragged = Math.abs(this.mx - start.x) > 10 || Math.abs(this.my - start.y) > 10;
                this.canvas.style.cursor = this.isMouseOnChar ? "pointer" : "default";
                if (!this.useThreeMat) {
                    requestVoice();
                }
            }
        };
        document.addEventListener("mousedown", async (m) => {
            this.isMouseDown = true;
            start.x = this.mx;
            start.y = this.my;
            this.canvas.style.cursor = this.isMouseOnChar ? "pointer" : "grab";
            if (!listening) {
                listening = true;
                document.addEventListener("mouseup", onMouseUp);
            }
            if (m.button !== 0) return;
            const g = m.target.closest('[role="button"]');
            if (g)
                switch (g.id) {
                    case "switch-mat":
                        this.isSmthLoading = true;
                        document.body.classList.add("".concat(g.id, "-loading"));
                        this.useThreeMat = !this.useThreeMat;
                        await switchMat(this);
                        if (this.useThreeMat) {
                            AudioUtils.pause(this.bgm);
                            resumeMusic = !this.bgm.paused;
                            restoreCamera = "block" === video.style.display;
                            toggleCamera(false);
                            this.isSmthLoading = false;
                        } else {
                            this.isSmthLoading = false;
                            requestVoice(true);
                            if (resumeMusic) {
                                AudioUtils.play(this.bgm);
                            }
                            if (restoreCamera) {
                                toggleCamera(true);
                            }
                        }
                        document.body.classList.remove("".concat(g.id, "-loading"));
                        break;
                    case "toggle-cam":
                        toggleCamera();
                        break;
                    case "toggle-layers":
                        setVoiceCallback(requestVoice);
                        if (this.activeChar.customToggleLayers) {
                            await customToggleLayers[this.charOrOutfit].init(
                                this.activeChar.parts,
                                this.mesh.material,
                                this.outlineMesh.material,
                                this.skin,
                            );
                            customToggleLayers[this.charOrOutfit]();
                            break;
                        }
                        toggleLayers(
                            this.activeChar.toggleableLayers,
                            this.charOrOutfit,
                            this.activeChar.parts,
                            this.mesh.material,
                            this.outlineMesh.material,
                        );
                        break;
                    case "go-fullscreen":
                        fullscreen();
                        break;
                    case "switch-palette":
                        this.paletteIndex = (this.paletteIndex + 1) % config.PALETTES.length;
                        updatePalette(
                            config.PALETTES[this.paletteIndex],
                            this.mesh.material,
                            this.outlineMesh.material,
                            this.eyeOverlayMesh.material,
                        );
                        requestVoice(true);
                        break;
                    case "toggle-music":
                        if (this.bgm.paused) {
                            AudioUtils.play(this.bgm);
                        } else {
                            AudioUtils.pause(this.bgm);
                        }
                }
        });
        this.videoBgWrapper = document.querySelector(".video-bg-wrapper");
        const video = this.videoBgWrapper.querySelector("#video-bg");
        let stream = null;
        const toggleCamera = async (m = null) => {
                if (stream && (m === false || (m === null && video.style.display === "block"))) {
                    stream.getVideoTracks()[0].stop();
                    video.style.display = "none";
                    this.bloomPass.enabled = true;
                    this.ambientLight.intensity = 1;
                    setColorGrading(this.mesh.material, true);
                    setPropsColorGrading(true);
                    video.srcObject = null;
                    video.pause();
                } else if (m === true || (m === null && video.style.display === "none"))
                    try {
                        stream = await navigator.mediaDevices.getUserMedia({
                            video: {
                                facingMode: {
                                    ideal: "environment",
                                },
                            },
                        });
                        video.srcObject = stream;
                        await new Promise((g) => (video.onloadedmetadata = g));
                        this.videoBgWrapper.style.aspectRatio = video.videoWidth / video.videoHeight;
                        this.videoBgWrapper.style.width =
                            window.innerWidth > window.innerHeight ? "100%" : "auto";
                        this.videoBgWrapper.style.height =
                            window.innerWidth > window.innerHeight ? "auto" : " 100%";
                        video.play();
                        video.style.display = "block";
                        this.bloomPass.enabled = false;
                        this.ambientLight.intensity = 1;
                        setColorGrading(this.mesh.material, false);
                        setPropsColorGrading(false);
                        requestVoice(true);
                    } catch (error) {
                        console.warn("Camera unavailable", error);
                    }
                if (config.SEE_THROUGH_BANGS) {
                    syncEyeAmbientLight(this.ambientLight);
                }
            },
            menu = document.querySelector(".menu");
        let speaking = false;
        const requestVoice = async (m = false, p = "") => {
            if (
                this.isFullyVisible &&
                !speaking &&
                (m || (!dragged && this.isMouseOnChar && !menu.matches(":hover")))
            ) {
                if (!this.activeChar.voicelines[p]) {
                    p = "main";
                }
                speaking = true;
                await playVoiceline(
                    this.activeChar.voicelines,
                    p,
                    this.charOrOutfit,
                    this.activeChar.voicelinesPath,
                );
                speaking = false;
            }
        };
        this.MouseDownActions.requestVoiceline = requestVoice;
    },
    setupMouseFollow() {
        const bindMesh = () => {
            this.inf = this.mesh.morphTargetInfluences;
            this.dict = this.mesh.morphTargetDictionary;
            this.headBone =
                this.mesh.skeleton.getBoneByName("Bip001Head") || this.mesh.skeleton.getBoneByName("頭");
            this.headBone.quaternion.identity();
            this.headPos = this.headBone.getWorldPosition(new THREE.Vector3());
        };
        bindMesh();
        this.setupMouseFollow.updateMeshProperties = bindMesh;
        const raycaster = new THREE.Raycaster(),
            pointer = new THREE.Vector2();
        this.updateMouse = (a) => {
            this.mx = a.clientX ?? a.changedTouches?.[0]?.clientX ?? this.mx;
            this.my = a.clientY ?? a.changedTouches?.[0]?.clientY ?? this.my;
            if (!this.lerpedMx) {
                [this.lerpedMx, this.lerpedMy] = [this.mx, this.my];
            }
            if (!this.useThreeMat) {
                pointer.x = 2 * (this.mx / window.innerWidth - 0.5);
                pointer.y = -2 * (this.my / window.innerHeight - 0.5);
                if (this.hitbox) {
                    raycaster.setFromCamera(pointer, this.cam);
                    this.isMouseOnChar = raycaster.intersectObject(this.hitbox).length > 0;
                    this.canvas.style.cursor = this.isMouseOnChar
                        ? this.isMouseDown
                            ? "grab"
                            : "pointer"
                        : this.isMouseDown
                          ? "grab"
                          : "default";
                }
            }
        };
        window.addEventListener("mousemove", this.updateMouse);
    },
    clock: new THREE.Clock(),
    animate() {
        requestAnimationFrame(this.animate);
        if (this.capture) return;
        if (this.isSmthLoading) {
            const c = performance.now();
            if (c - this.lastLoadingFrame < 1e3 / this.LOADING_FPS_CAP) return;
            this.lastLoadingFrame = c;
        }
        const delta = this.clock.getDelta(),
            elapsed = this.clock.elapsedTime,
            target = this.dirLight.target.position,
            angle = -elapsed * config.DIR_LIGHT_SPEED + Math.PI;
        this.dirLight.position.set(
            target.x + Math.cos(angle) * config.DIR_LIGHT_RADIUS,
            target.y,
            target.z + Math.sin(angle) * config.DIR_LIGHT_RADIUS,
        );
        if (this.dirLightHelper.visible) {
            this.dirLightHelper.update();
        }
        if (this.useThreeMat) {
            this.renderer.render(this.scene, this.cam);
        } else {
            this.mixer?.update(delta);
            this.blink(elapsed);
            this.followMouse();
            updateTimeUniforms(elapsed, this.mesh.material);
            this.scene.updateMatrixWorld(true);
            this.mesh.skeleton.update();
            updateHeadUniforms(this);
            if (!this.isSmthLoading) {
                updateDepthUniforms(
                    this.charOrOutfit,
                    this.mesh,
                    this.composer.readBuffer,
                    this.cam,
                    this.skin.folder,
                    this.renderTargetLookup,
                    {
                        "": this.depthTarget,
                        bangs: this.bangsDepthTarget,
                        ...(this.activeChar.uniforms?.Bangs?.upDepth
                            ? {
                                  up: this.upDepthTarget,
                              }
                            : {}),
                    },
                    this.outlineMesh,
                    this.renderer,
                    this.scene,
                );
            }
            if (config.SEE_THROUGH_BANGS) {
                updateEyeOverlay(
                    this.dirLight,
                    this.renderer,
                    this.eyeRenderTarget,
                    this.cam,
                    this.headBone,
                    this.activeChar,
                    this.mesh.material,
                );
            }
            updateProps(delta, elapsed);
            this.composer.render();
        }
    },
    lerp: (t, n, i) => (1 - i) * t + i * n,
    headScreenPos: new THREE.Vector3(),
    followMouse() {
        if (this.dontFollowTouch && this.prevMx === this.mx && this.prevMy === this.my) return;
        this.lerpedMx = this.lerp(this.lerpedMx, this.mx, this.FOLLOW_MOUSE_LERP);
        this.lerpedMy = this.lerp(this.lerpedMy, this.my, this.FOLLOW_MOUSE_LERP);
        const head = this.headScreenPos.copy(this.headPos).project(this.cam),
            dx = 2 * (this.lerpedMx / window.innerWidth - 0.5) - head.x,
            dy = -2 * (this.lerpedMy / window.innerHeight - 0.5) - head.y,
            horizontal = Math.min(Math.abs(dx) * this.EYE_MAX_X, this.EYE_MAX_X),
            vertical = Math.min(Math.abs(dy) * this.EYE_MAX_Y, this.EYE_MAX_Y);
        this.inf[this.dict.Pupil_L] = dx > 0 ? horizontal : 0;
        this.inf[this.dict.Pupil_R] = dx < 0 ? horizontal : 0;
        this.inf[this.dict.Pupil_Up] = dy > 0 ? vertical : 0;
        this.inf[this.dict.Pupil_Down] = dy < 0 ? vertical : 0;
        this.headBone.rotation[this.activeChar.headRotAxis] =
            dx *
            this.HEAD_MAX_X *
            (isFacingCam(this.cam, this.mesh, [0, 1, 0], this.activeChar.flipIsFacingCam) ? 1 : -1);
        this.headBone.rotation[this.activeChar.headRotAxisUpDown] =
            -dy * this.HEAD_MAX_Y + this.activeChar.headOffsetY;
    },
    blinkDur: 0.133,
    blinkWeights: [1.2, 0.375, 1.5],
    lastBlink: 0,
    blinkInterval: 0,
    blink(elapsed) {
        const sinceBlink = elapsed - this.lastBlink;
        if (sinceBlink > this.blinkInterval && this.inf[this.dict.E_Close] === 0) {
            this.blinkDur = (this.BLINK_DUR * (0.2 * Math.random() + 0.2)) / 0.3;
            this.blinkWeights = [
                Math.random() * (1.35 - 1.05) + 1.05,
                Math.random() * (0.45 - 0.3) + 0.3,
                Math.random() * (1.65 - 1.35) + 1.35,
            ];
            this.lastBlink = elapsed;
            this.blinkInterval = 7.5 * Math.random() + 7.5;
            return;
        }
        const holdEnd = this.blinkDur * this.blinkWeights[0] * 2 * this.blinkWeights[1];
        if (sinceBlink < this.blinkDur * this.blinkWeights[0]) {
            this.inf[this.dict.E_Close] = Math.min(1, sinceBlink / this.blinkDur);
        } else {
            if (sinceBlink < holdEnd) {
                this.inf[this.dict.E_Close] = 1;
            } else {
                if (sinceBlink < 1.5 * holdEnd * this.blinkWeights[2]) {
                    this.inf[this.dict.E_Close] = Math.max(0, 1 - (sinceBlink - holdEnd) / this.blinkDur);
                } else {
                    this.inf[this.dict.E_Close] = 0;
                }
            }
        }
    },
};
if (new URLSearchParams(location.search).has("capture")) installCapture(viewer);
viewer.init().catch((error) => {
    clearInterval(viewer.loadingInterval);
    console.error(error);
    document.querySelector(".loading-text").textContent = "Load failed: " + error.message;
});
