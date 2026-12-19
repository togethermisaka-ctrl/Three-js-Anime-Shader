import { updateBindings } from "./shader-linker.mjs";

const validate = process.argv.includes("--validate");
const { modules, groups } = await updateBindings({ validate, check: process.argv.includes("--check") });
const exports = modules.reduce((n, module) => n + module.lines.length, 0);
console.log(`[wgsl] ${modules.length} entries · ${exports} exports · ${groups.length} includes${validate ? " · validated" : ""}`);
