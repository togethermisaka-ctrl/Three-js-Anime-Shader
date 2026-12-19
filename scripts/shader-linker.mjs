// vgpu/three makes one Three.js CodeNode for each call to tslExports. All
// exports in that call share one WGSL include. Keep only declarations which
// depend on one another together, so a shared helper is never emitted twice.
import { readdir, readFile, writeFile } from "node:fs/promises";
import { relative, resolve } from "node:path";
import { resolveShader } from "@vgpu/wgsl/runtime";

const types = {
    f32: 'Node<"float">', vec2f: 'Node<"vec2">', vec3f: 'Node<"vec3">', vec4f: 'Node<"vec4">',
    sampler: "Node", "texture_2d<f32>": "TextureNode",
};

function nodeType(token, input = false) {
    if (!Object.hasOwn(types, token)) throw new Error(`Unsupported TSL bridge type ${token}`);
    if (input && token === "f32") return 'Node<"float"> | number';
    return types[token];
}

// Input is vgpu's whitespace-minified output, already free of comments.
// This bridge accepts named declarations and scalar/vector/texture signatures.
function declarations(wgsl) {
    const out = [];
    let depth = 0, start = 0;
    for (let i = 0; i < wgsl.length; i++) {
        const ch = wgsl[i];
        if (ch === "{") depth++;
        else if (ch === "}") depth--;
        if (depth === 0 && (ch === "}" || ch === ";")) {
            const text = wgsl.slice(start, i + 1).trim();
            start = i + 1;
            if (text === ";") continue;
            const name = /^(?:@\w+(?:\([^)]*\))?\s*)*(?:fn|struct|const|alias|override|var(?:<[^>]*>)?)\s+(\w+)/.exec(text)?.[1];
            if (!name) throw new Error(`Unsupported top-level WGSL: ${text.slice(0, 60)}`);
            out.push({ name, text });
        }
    }
    if (depth !== 0 || wgsl.slice(start).trim()) throw new Error("Unterminated WGSL declaration");
    return out;
}

// vgpu's module hashes include absolute paths. Replace them with stable,
// human-readable paths. Reject ambiguous prefixes even if the bodies match.
function portable(resolved, root, owners) {
    const names = new Map();
    for (const m of resolved.ast.modules) {
        const file = relative(root, m.path).replaceAll("\\", "/");
        const id = file.replace(/\.wgsl$/, "").replace(/\W/g, "_");
        const other = owners.get(id);
        if (other && other !== file) throw new Error(`WGSL module name collision: ${file} and ${other}`);
        owners.set(id, file);
        names.set(m.hash8, id);
    }
    const rename = text => text.replace(/\b_vgsl_([0-9a-f]{8})__/g, (match, hash) => {
        if (!names.has(hash)) throw new Error(`Unknown vgpu module prefix ${match}`);
        return `_vgsl_${names.get(hash)}__`;
    });
    return { wgsl: rename(resolved.wgsl), rename };
}

function signature(text, { name, parameterNames }) {
    const match = /^fn\s+\w+\s*\(([^)]*)\)\s*->\s*(\w+)\s*\{/.exec(text);
    if (!match) throw new Error(`Unsupported TSL signature for ${name}`);
    const values = match[1].split(",").filter(s => s.trim()).map(s => s.split(":")[1]?.trim());
    if (parameterNames.length !== values.length) throw new Error(`Invalid signature: ${name}`);
    const args = parameterNames.map((n, i) => `${n}: ${nodeType(values[i], true)}`);
    return `    ${name}(args: { ${args.join("; ")} }): ${nodeType(match[2])};`;
}

// Undirected connected components of the resolved symbol graph. A declaration
// belongs to exactly one include, even across entries and nested imports.
function partition(symbols, functions) {
    const edges = new Map([...symbols.keys()].map(key => [key, new Set()]));
    for (const [name, text] of symbols) {
        for (const token of text.match(/\b[A-Za-z_]\w*/g) ?? []) {
            if (token === name || !symbols.has(token)) continue;
            edges.get(name).add(token);
            edges.get(token).add(name);
        }
    }
    const seen = new Set(), groups = [];
    for (const { resolvedName } of functions) {
        if (seen.has(resolvedName)) continue;
        const group = new Set([resolvedName]);
        for (const name of group) {
            seen.add(name);
            for (const next of edges.get(name)) group.add(next);
        }
        const wgsl = [...group].map(name => symbols.get(name)).join("\n");
        const functionExports = functions.filter(f => group.has(f.resolvedName));
        groups.push({ wgsl, functionExports });
    }
    return groups;
}

export async function linkShaders(root = resolve("gpu/shaders"), validate = false) {
    const symbols = new Map(), owners = new Map(), functions = [], modules = [];
    const entries = (await readdir(root)).filter(name => name.endsWith(".wgsl")).sort();
    for (const file of entries) {
        const module = file.slice(0, -5);
        if (!/^[a-zA-Z]\w*$/.test(module)) throw new Error(`Invalid shader entry name: ${file}`);
        const entry = resolve(root, file);
        const resolved = await resolveShader({
            entry, validate: validate ? "require" : false, minify: { whitespace: true },
        });
        if (resolved.diagnostics.some(d => d.severity === "error")) throw new Error(JSON.stringify(resolved.diagnostics));
        const { wgsl, rename } = portable(resolved, root, owners);
        for (const { name, text } of declarations(wgsl)) {
            const previous = symbols.get(name);
            if (previous && previous !== text) throw new Error(`Conflicting WGSL declarations for ${name}`);
            symbols.set(name, text);
        }

        // functionExports also contains imported helpers. Expose only the entry's own API.
        const own = resolved.ast.modules.find(m => m.path === entry);
        const lines = [];
        for (const f of resolved.functionExports) {
            if (!f.resolvedName.startsWith(`_vgsl_${own.hash8}__`)) continue;
            const resolvedName = rename(f.resolvedName);
            if (!symbols.has(resolvedName)) throw new Error(`Missing declaration ${resolvedName}`);
            const name = `${module}__${f.name}`;
            if (functions.some(fn => fn.name === name)) throw new Error(`Duplicate shader export ${name}`);
            functions.push({ name, resolvedName, parameterNames: f.parameterNames });
            lines.push({ name: f.name, declaration: signature(symbols.get(resolvedName), f) });
        }
        if (!lines.length) throw new Error(`${file} exports no TSL functions. Put helper-only modules in a subfolder.`);
        modules.push({ module, lines });
    }
    const groups = partition(symbols, functions);
    if (validate) await validateIncludes(groups);
    return { groups, modules };
}

// In addition to validating authored entries with vgpu, compile the exact WGSL
// blocks after prefix normalization and partitioning. No device is needed for dev/build.
async function validateIncludes(groups) {
    const { createNodeAdapter } = await import("@vgpu/adapter-node");
    const { gpu } = await createNodeAdapter().requestDevice();
    try {
        for (const { wgsl, functionExports } of groups) {
            const label = functionExports.map(f => f.name).join(", ");
            gpu.pushErrorScope("validation");
            const shader = gpu.createShaderModule({ label, code: wgsl });
            const info = await shader.getCompilationInfo();
            const error = await gpu.popErrorScope();
            const issues = info.messages.filter(m => m.type === "error");
            if (error || issues.length) {
                throw new Error(`Invalid linked WGSL (${label}): ${issues.map(m => m.message).join("\n") || error.message}`);
            }
        }
    } finally {
        gpu.destroy();
    }
}

export function bindingSource({ groups, modules }) {
    const generated = [
        "// Generated by npm run shaders from gpu/shaders. Edit the WGSL files, not this file.",
        'import type { Node, TextureNode } from "three/webgpu";',
        'import { tslExports } from "vgpu/three";',
        "",
        "const groups = [",
        ...groups.map(group => `    ${JSON.stringify(group)},`),
        "];",
        "",
        "const functions = new Map(groups.flatMap(group => {",
        "    const names = group.functionExports.map(f => f.name);",
        "    return Object.entries(tslExports(group)(...names));",
        "}));",
        "",
        "function bind<T>(module: string, names: string[]) {",
        "    return Object.fromEntries(names.map(name => [name, functions.get(`${module}__${name}`)])) as T;",
        "}",
        "",
    ];
    for (const { module, lines } of modules) {
        generated.push(`export const ${module} = bind<{\n${lines.map(l => l.declaration).join("\n")}\n}>(${JSON.stringify(module)}, ${JSON.stringify(lines.map(l => l.name))});`);
    }
    return generated.join("\n") + "\n";
}

export async function updateBindings({ root = resolve("gpu"), validate = false, check = false } = {}) {
    const library = await linkShaders(resolve(root, "shaders"), validate);
    const target = resolve(root, "src/bindings.ts");
    const content = bindingSource(library);
    const previous = await readFile(target, "utf8").catch(e => {
        if (e.code !== "ENOENT") throw e;
        return "";
    });
    if (content !== previous.replaceAll("\r\n", "\n")) {
        if (check) throw new Error("WGSL bindings are stale. Run npm run shaders.");
        await writeFile(target, content);
    }
    return library;
}
