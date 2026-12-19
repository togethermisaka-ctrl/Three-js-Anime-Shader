// Links the WGSL modules in gpu/shaders into one TSL code bundle and typed bindings.
//
//   npm run shaders            regenerate gpu/src/bindings.ts
//   npm run check:shaders      fail when the committed bindings are stale (also validates)
//
// Every top-level .wgsl file is an entry module whose exports become `<module>.<fn>(args)`
// TSL calls. Files in subfolders (common/, features/) are libraries: import them from any
// number of entry modules. vgpu mangles every declaration by its source module, so a helper
// shared by two entry modules resolves to the same name in both. Three.js dedupes code
// includes by node identity, not by name, so emitting one include per entry module would
// declare shared helpers twice in a material that calls both. Linking all entry modules into
// one deduplicated source avoids that.
import { readdir, readFile, writeFile } from "node:fs/promises";
import { relative, resolve } from "node:path";
import { resolveShader } from "@vgpu/wgsl/runtime";

const types = {
    f32: 'Node<"float">', vec2f: 'Node<"vec2">', vec3f: 'Node<"vec3">', vec4f: 'Node<"vec4">',
    sampler: "Node", "texture_2d<f32>": "TextureNode",
};

function nodeType(token, input = false) {
    if (!types[token]) throw new Error(`Unsupported TSL bridge type ${token}`);
    if (input && token === "f32") return 'Node<"float"> | number';
    return types[token];
}

// Split resolved WGSL into top-level declarations, keyed by their (mangled) names.
function declarations(wgsl) {
    const source = wgsl.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
    const out = [];
    let depth = 0, start = 0;
    for (let i = 0; i < source.length; i++) {
        const ch = source[i];
        if (ch === "{") depth++;
        else if (ch === "}" && --depth === 0) { out.push(source.slice(start, i + 1)); start = i + 1; }
        else if (ch === ";" && depth === 0) { out.push(source.slice(start, i + 1)); start = i + 1; }
    }
    if (source.slice(start).trim()) throw new Error("Unterminated WGSL declaration");
    return out.map(text => text.trim()).filter(Boolean).map(text => {
        const name = /^(?:@\w+(?:\([^)]*\))?\s*)*(?:fn|struct|const|alias|override|var(?:<[^>]*>)?)\s+(\w+)/.exec(text)?.[1];
        if (!name) throw new Error(`Unsupported top-level WGSL: ${text.slice(0, 60)}`);
        return { name, text };
    });
}

// Production builds ship the bundle without indentation or blank lines.
const compact = text => text.split("\n").map(line => line.trim()).filter(Boolean).join("\n");

const validate = process.argv.includes("--validate");

// vgpu prefixes each module's declarations with a hash of its absolute path, which differs
// between checkouts. Rename the prefixes after the module's path inside gpu/shaders so the
// generated bindings are the same on every machine.
function portable(resolved) {
    const names = new Map(resolved.ast.modules.map(m => [m.hash8,
        relative(resolve("gpu/shaders"), m.path).replaceAll("\\", "/").replace(/\.wgsl$/, "").replace(/\W/g, "_")]));
    const rename = text => text.replace(/_vgsl_([0-9a-f]{8})__/g, (match, hash) => {
        if (!names.has(hash)) throw new Error(`Unknown vgpu module prefix ${match}`);
        return `_vgsl_${names.get(hash)}__`;
    });
    return {
        ...resolved, wgsl: rename(resolved.wgsl),
        functionExports: resolved.functionExports.map(f => ({ ...f, resolvedName: rename(f.resolvedName) })),
    };
}
const linked = new Map();
const functionExports = [];
const modules = [];
for (const file of (await readdir("gpu/shaders")).filter(name => name.endsWith(".wgsl")).sort()) {
    const module = file.slice(0, -5);
    const resolved = portable(await resolveShader({ entry: resolve("gpu/shaders", file), validate: validate ? "require" : false }));
    if (resolved.diagnostics.some(d => d.severity === "error")) throw new Error(JSON.stringify(resolved.diagnostics));
    for (const { name, text } of declarations(resolved.wgsl)) {
        const previous = linked.get(name);
        if (previous !== undefined && previous !== text) throw new Error(`Conflicting WGSL declarations for ${name}`);
        linked.set(name, text);
    }
    const lines = [];
    for (const { name, resolvedName, parameterNames } of resolved.functionExports) {
        const signature = resolved.wgsl.match(new RegExp(`fn\\s+${resolvedName}\\s*\\(([^)]*)\\)\\s*->\\s*(\\w+)`));
        if (!signature) throw new Error(`Missing signature for ${name}`);
        const values = signature[1].split(",").filter(s => s.trim()).map(s => s.split(":")[1].trim());
        if (parameterNames.length !== values.length) throw new Error(`Invalid signature: ${name}`);
        const args = parameterNames.map((n, i) => `${n}: ${nodeType(values[i], true)}`);
        functionExports.push({ name: `${module}__${name}`, resolvedName, parameterNames });
        lines.push({ name, declaration: `    ${name}(args: { ${args.join("; ")} }): ${nodeType(signature[2])};` });
    }
    modules.push({ module, lines });
    console.log(`[wgsl] ${file} · ${lines.length} functions${resolved.validation?.attempted && resolved.validation.ok ? " · validated" : ""}`);
}

const bundle = compact([...linked.values()].join("\n"));
const generated = [
    "// Generated by npm run shaders from gpu/shaders. Edit the WGSL files, not this file.",
    'import type { Node, TextureNode } from "three/webgpu";',
    'import { tslExports } from "vgpu/three";',
    "",
    `const wgsl = ${JSON.stringify(bundle)};`,
    `const select = tslExports({ wgsl, functionExports: ${JSON.stringify(functionExports)} });`,
    "",
    "function bind<T>(module: string, names: string[]) {",
    "    const fns = select(...names.map(name => `${module}__${name}`));",
    "    return Object.fromEntries(names.map(name => [name, fns[`${module}__${name}`]])) as T;",
    "}",
    "",
];
for (const { module, lines } of modules) {
    generated.push(`export const ${module} = bind<{\n${lines.map(l => l.declaration).join("\n")}\n}>(${JSON.stringify(module)}, ${JSON.stringify(lines.map(l => l.name))});`);
}
const target = "gpu/src/bindings.ts";
const content = generated.join("\n") + "\n";
const previous = await readFile(target, "utf8").catch(() => "");
console.log(`[wgsl] linked ${linked.size} declarations · ${(bundle.length / 1024).toFixed(1)} KiB`);
if (content !== previous.replaceAll("\r\n", "\n")) {
    if (process.argv.includes("--check")) throw new Error("WGSL bindings are stale. Run npm run shaders.");
    await writeFile(target, content);
}
