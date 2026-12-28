/**
 * Module hook preload for running BrainHarness workspace TypeScript packages
 * directly inside Tear's `js({ engine: "node" })` host processes.
 *
 * Pure in-process JS (zero subprocesses, so Tear's child_process sandbox is
 * never triggered):
 *   1. Maps `@brainharness/<pkg>(/<subpath>)` to this worktree's `packages/<pkg>/...`
 *      (so symlinked `node_modules` never pulls files from another worktree).
 *   2. Resolves `.js` relative imports in `.ts` source files to `.ts`/`.tsx`.
 *   3. Strips types via Node's built-in `stripTypeScriptTypes`, falling back to
 *      TypeScript's pure-JS `transpileModule` only for files containing syntax
 *      that strip-only mode rejects (e.g. `ClaudeCodeError` enum).
 */
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks, stripTypeScriptTypes } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const WORKTREE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const PACKAGES_DIR = join(WORKTREE_ROOT, "packages");
const PACKAGE_JSON_CACHE = new Map();
let tsModule;

function loadTs() {
	if (!tsModule) {
		tsModule = require("typescript");
	}
	return tsModule;
}

function readPkgJson(pkgDir) {
	if (!PACKAGE_JSON_CACHE.has(pkgDir)) {
		const pkgPath = join(pkgDir, "package.json");
		PACKAGE_JSON_CACHE.set(pkgDir, existsSync(pkgPath) ? JSON.parse(readFileSync(pkgPath, "utf8")) : null);
	}
	return PACKAGE_JSON_CACHE.get(pkgDir);
}

function resolveExportTarget(target, pkgDir) {
	if (typeof target === "string") return join(pkgDir, target);
	if (target && typeof target === "object") {
		for (const key of ["import", "default", "types"]) {
			if (typeof target[key] === "string") return join(pkgDir, target[key]);
		}
	}
	return null;
}

function resolveWorkspaceSpecifier(specifier) {
	if (!specifier.startsWith("@brainharness/")) return null;
	const rest = specifier.slice("@brainharness/".length);
	const slash = rest.indexOf("/");
	const pkgName = slash === -1 ? rest : rest.slice(0, slash);
	const subKey = slash === -1 ? "." : `./${rest.slice(slash + 1)}`;
	const pkgDir = join(PACKAGES_DIR, pkgName);
	const pkg = readPkgJson(pkgDir);
	if (!pkg || !pkg.exports) return null;

	const exp = pkg.exports;
	if (typeof exp === "string" && subKey === ".") {
		return join(pkgDir, exp);
	}
	if (exp && typeof exp === "object") {
		if (subKey in exp) {
			const direct = resolveExportTarget(exp[subKey], pkgDir);
			if (direct && existsSync(direct)) return direct;
		}
		for (const [pattern, target] of Object.entries(exp)) {
			const star = pattern.indexOf("*");
			if (star === -1) continue;
			const prefix = pattern.slice(0, star);
			const suffix = pattern.slice(star + 1);
			if (!subKey.startsWith(prefix) || !subKey.endsWith(suffix)) continue;
			const match = subKey.slice(prefix.length, subKey.length - suffix.length);
			const raw = resolveExportTarget(target, pkgDir);
			if (!raw) continue;
			const replaced = raw.replace("*", match);
			if (existsSync(replaced)) return replaced;
			if (replaced.endsWith(".js")) {
				const tsCandidate = replaced.slice(0, -3) + ".ts";
				if (existsSync(tsCandidate)) return tsCandidate;
				const tsxCandidate = replaced.slice(0, -3) + ".tsx";
				if (existsSync(tsxCandidate)) return tsxCandidate;
			}
		}
	}
	return null;
}

function preserveQuery(resolvedPath, originalSpecifier) {
	const q = originalSpecifier.indexOf("?");
	const url = pathToFileURL(resolvedPath).href;
	return q === -1 ? url : `${url}${originalSpecifier.slice(q)}`;
}

const KEY = Symbol.for("@brainharness/tear-ts-preload");
if (!globalThis[KEY]) {
	globalThis[KEY] = true;
	registerHooks({
		resolve(specifier, context, nextResolve) {
			if (specifier.startsWith("@brainharness/")) {
				const q = specifier.indexOf("?");
				const bare = q === -1 ? specifier : specifier.slice(0, q);
				const resolved = resolveWorkspaceSpecifier(bare);
				if (resolved) {
					return nextResolve(preserveQuery(resolved, specifier), context);
				}
			}
			if (
				context.parentURL?.startsWith("file:") &&
				(specifier.startsWith("./") || specifier.startsWith("../"))
			) {
				const parentPath = fileURLToPath(context.parentURL.split("?")[0]);
				if (parentPath.startsWith(PACKAGES_DIR) || parentPath.startsWith(join(WORKTREE_ROOT, "tests"))) {
					const q = specifier.indexOf("?");
					const bare = q === -1 ? specifier : specifier.slice(0, q);
					if (bare.endsWith(".js")) {
						const candidate = resolve(dirname(parentPath), bare.slice(0, -3) + ".ts");
						if (existsSync(candidate)) {
							return nextResolve(preserveQuery(candidate, specifier), context);
						}
					}
				}
			}
			return nextResolve(specifier, context);
		},
		load(url, context, nextLoad) {
			if (url.startsWith("file:")) {
				const filePath = fileURLToPath(url.split("?")[0]);
				if (filePath.endsWith(".json") && !/[\\/]node_modules[\\/]/.test(filePath)) {
					const source = readFileSync(filePath, "utf8");
					return { format: "json", source, shortCircuit: true };
				}
				if (
					(filePath.endsWith(".ts") || filePath.endsWith(".tsx")) &&
					!/[\\/]node_modules[\\/]/.test(filePath)
				) {
					const source = readFileSync(filePath, "utf8");
					if (!filePath.endsWith(".tsx")) {
						try {
							const stripped = stripTypeScriptTypes(source, { mode: "strip", sourceUrl: filePath });
							return { format: "module", source: stripped, shortCircuit: true };
						} catch {
							// Fall back to TypeScript transpiler for enums / parameter properties.
						}
					}
					const ts = loadTs();
					const out = ts.transpileModule(source, {
						fileName: filePath,
						compilerOptions: {
							module: ts.ModuleKind.ESNext,
							target: ts.ScriptTarget.ESNext,
							jsx: ts.JsxEmit.ReactJSX,
							verbatimModuleSyntax: false,
						},
					});
					return { format: "module", source: out.outputText, shortCircuit: true };
				}
			}
			return nextLoad(url, context);
		},
	});
}
