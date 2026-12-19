import { chromium } from "playwright-core";

// Flags that let headless Chromium present WebGPU canvases on machines without a GPU:
// SwiftShader Vulkan for Dawn, and ANGLE on the same Vulkan device so the compositor can
// share swap-chain images with it (the default GL compositor cannot).
export const SWIFTSHADER = ["--enable-unsafe-webgpu", "--use-angle=vulkan",
    "--enable-features=Vulkan,DefaultANGLEVulkan,VulkanFromANGLE", "--use-vulkan=swiftshader", "--disable-vulkan-surface"];

/**
 * BROWSER_PATH    run a specific Chromium build instead of an installed Chrome channel
 * BROWSER_CHANNEL Playwright channel when BROWSER_PATH is unset (default "chrome")
 * HEADLESS_GPU    "swiftshader" adds the flags above (default when BROWSER_PATH is set)
 * BROWSER_ARGS    replaces all extra flags
 */
export function launch() {
    const executablePath = process.env.BROWSER_PATH;
    const preset = process.env.HEADLESS_GPU ?? (executablePath ? "swiftshader" : "");
    const args = process.env.BROWSER_ARGS !== undefined ? process.env.BROWSER_ARGS.split(/\s+/).filter(Boolean)
        : preset === "swiftshader" ? SWIFTSHADER : [];
    return chromium.launch({
        headless: true, args,
        ...(executablePath ? { executablePath } : { channel: process.env.BROWSER_CHANNEL || "chrome" }),
    });
}
