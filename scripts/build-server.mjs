/**
 * build-server.mjs — assemble the standalone Effect server payload in dist/server/.
 *
 * Bundles packages/server/src/index.ts with esbuild (externalizing npm deps),
 * copies the built Vite SPA (packages/app/dist → dist/server/web), core plugins,
 * authoring kit, prompts, unbundled worker scripts, and a symlink-free runtime
 * node_modules closure. Keeps all data/secret/repo-leak safety refusals.
 *
 * Usage:
 *   node scripts/build-server.mjs [--assets-only]
 *
 * --assets-only skips failing on a missing packages/server/src/index.ts or
 * packages/app/dist/ so asset staging and node_modules closure checks can run
 * before the server/app entrypoints are built.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import * as esbuild from "esbuild";
import { validateCorePackages } from "./build-core-plugins.mjs";
import { buildPluginAuthoring } from "./build-plugin-authoring.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const OUT = path.join(ROOT, "dist", "server");
const OUT_MODULES = path.join(OUT, "node_modules");
const ROOT_MODULES = path.join(ROOT, "node_modules");
const ASSETS_ONLY = process.argv.includes("--assets-only");

const exists = (p) => fs.existsSync(p);
const copyTree = (from, to, opts = {}) => {
	fs.cpSync(from, to, { recursive: true, ...opts });
};

function readJson(file) {
	return JSON.parse(fs.readFileSync(file, "utf8"));
}

/**
 * Verify an assembled server payload directory (dist/server) against all
 * data/secret/repo-leak safety refusals and runtime asset requirements.
 * Throws on violation; the CLI wrapper logs the message and exits 1.
 */
export function verifyServerPayload({ root = ROOT, out = path.join(root, "dist", "server"), assetsOnly = false } = {}) {
	const outModules = path.join(out, "node_modules");
	const refuse = (message) => {
		throw new Error(message);
	};

	// Safety refusals: no learner data, dev secrets, build/repo directories, or electron runtime.
	if (exists(path.join(out, "data"))) {
		refuse("[build-server] REFUSING: dist/server contains a data/ directory.");
	}
	for (const entry of fs.readdirSync(out)) {
		if (
			entry === "auth.json" ||
			/^(chatgpt|github-copilot|xai)-credentials\.json/.test(entry) ||
			/^\.env($|\.)/.test(entry)
		) {
			refuse(`[build-server] REFUSING: dist/server contains secret file: ${entry}`);
		}
		if (["AGENTS.md", "app", "components", "docs", "electron", "packages", "plugins", "tests"].includes(entry)) {
			refuse(`[build-server] REFUSING: dist/server contains unexpected repository entry: ${entry}`);
		}
	}
	if (exists(path.join(outModules, "electron"))) {
		refuse("[build-server] REFUSING: dist/server/node_modules contains dev electron runtime.");
	}

	// Runtime asset sanity verification
	const sourceFiles = (directory, pattern) =>
		fs.readdirSync(path.join(root, directory), { withFileTypes: true })
			.filter((entry) => entry.isFile() && pattern.test(entry.name))
			.map((entry) => path.join(directory, entry.name));

	let requiredAssetCount = 0;
	const requireAsset = (asset) => {
		const full = path.join(out, asset);
		if (!fs.statSync(full, { throwIfNoEntry: false })?.isFile()) {
			refuse(`[build-server] runtime asset missing from payload: ${asset}`);
		}
		requiredAssetCount++;
	};

	const pdfjs = "node_modules/pdfjs-dist";
	const photon = "node_modules/@silvia-odwyer/photon-node";
	const pi = "node_modules/@earendil-works/pi-ai/dist";
	const promptDir = "packages/core/src/agent/prompts";

	const requiredAssets = [
		"package.json",
		"core-plugins.json",
		"scripts/plugin-loader.cjs",
		"workers/session-query/worker.cjs",
		"workers/session-query/sqlite.cjs",
		"workers/session-query/grep.cjs",
		"workers/image-processing/LICENSE",
		...sourceFiles("packages/core/src/agent/image-processing", /\.mjs$/).map((f) => path.join("workers/image-processing", path.basename(f))),
		"prompts/system-prompt.md",
		...["teacher", "prober", "practice", "shared", "side-chat"].flatMap((dir) =>
			sourceFiles(`${promptDir}/${dir}`, /^\d+-[\w.-]+\.md$/).map((f) => path.join("prompts", dir, path.basename(f))),
		),
		"web/plugin-authoring/learnharness-plugins.zip",
		`${pdfjs}/legacy/build/pdf.mjs`,
		`${pdfjs}/legacy/build/pdf.worker.mjs`,
		...sourceFiles(`${pdfjs}/standard_fonts`, /\.(?:ttf|pfb)$/),
		...["jbig2.wasm", "openjpeg.wasm", "qcms_bg.wasm", "jbig2_nowasm_fallback.js", "openjpeg_nowasm_fallback.js"].map((file) => `${pdfjs}/wasm/${file}`),
		...["package.json", "index.js", "js-binding.js", "geometry.js", "load-image.js"].map((file) => `node_modules/@napi-rs/canvas/${file}`),
		...["package.json", "index.js", "js-binding.js"].map((file) => `node_modules/@resvg/resvg-js/${file}`),
		`${photon}/package.json`,
		`${photon}/photon_rs.js`,
		`${photon}/photon_rs_bg.wasm`,
		...sourceFiles("node_modules/@puppeteer/browsers/lib/browser-data", /\.js$/),
		...sourceFiles(`${pi}/providers/data`, /\.json$/),
		...["load", "github-copilot", "xai", "device-code", "trusted-url"].map((file) => `${pi}/auth/oauth/${file}.js`),
		`${pi}/utils/sleep.js`,
		...fs.globSync("node_modules/@earendil-works/pi-agent-core/dist/**/*.json", { cwd: root }),
		"node_modules/gcp-metadata/package.json",
		"node_modules/gcp-metadata/build/src/index.js",
		"node_modules/gcp-metadata/build/src/gcp-residency.js",
		"node_modules/json-bigint/package.json",
		"node_modules/json-bigint/index.js",
		"node_modules/json-bigint/lib/parse.js",
		"node_modules/json-bigint/lib/stringify.js",
		"node_modules/bignumber.js/package.json",
		"node_modules/bignumber.js/bignumber.js",
	];

	if (!assetsOnly) {
		requiredAssets.unshift("index.js");
	}
	for (const asset of requiredAssets.map((a) => path.normalize(a))) requireAsset(asset);

	// Native platform sibling packages for canvas and resvg must be real directories.
	for (const [scope, name] of [["@napi-rs", "canvas"], ["@resvg", "resvg-js"]]) {
		const directory = path.join("node_modules", scope);
		const packages = fs.readdirSync(path.join(root, directory)).filter((pkg) =>
			pkg.startsWith(`${name}-${process.platform}-${process.arch}`) ||
			(process.platform === "darwin" && pkg === `${name}-darwin-universal`));
		if (packages.length === 0) {
			refuse(`[build-server] runtime native package missing from build: ${scope}/${name}-${process.platform}-${process.arch}`);
		}
		for (const pkg of packages) {
			const pkgDir = path.join(out, directory, pkg);
			const stat = fs.lstatSync(pkgDir, { throwIfNoEntry: false });
			if (!stat || !stat.isDirectory() || stat.isSymbolicLink()) {
				refuse(`[build-server] REFUSING: ${path.join(directory, pkg)} is not a real directory.`);
			}
			const manifest = path.join(directory, pkg, "package.json");
			requireAsset(manifest);
			const { main } = readJson(path.join(root, manifest));
			requireAsset(path.join(directory, pkg, main));
		}
	}

	// Native dictation worker + real sibling sherpa-onnx packages.
	const sherpaPlatform = `sherpa-onnx-${process.platform === "win32" ? "win" : process.platform}-${process.arch}`;
	const sherpaLibs = process.platform === "win32"
		? ["onnxruntime_providers_shared.dll", "onnxruntime.dll", "sherpa-onnx-c-api.dll", "sherpa-onnx-cxx-api.dll"]
		: ["libonnxruntime", "libsherpa-onnx-c-api", "libsherpa-onnx-cxx-api"].map((name) => `${name}.${process.platform === "darwin" ? "dylib" : "so"}`);
	const sherpaFiles = [
		"package.json", "addon.js", "addon-static-import.js", "sherpa-onnx.js", "audio-tagg.js", "keyword-spotter.js",
		"non-streaming-asr.js", "non-streaming-speaker-diarization.js", "non-streaming-speech-denoiser.js", "non-streaming-tts.js",
		"online-speech-denoiser.js", "punctuation.js", "resampler.js", "speaker-identification.js", "spoken-language-identification.js",
		"streaming-asr.js", "types.js", "vad.js",
	];
	for (const asset of [
		"workers/local-stt/worker.cjs",
		"workers/local-stt/split.cjs",
		...sherpaFiles.map((name) => `node_modules/sherpa-onnx-node/${name}`),
		...["sherpa-onnx.node", "package.json", ...sherpaLibs].map((name) => `node_modules/${sherpaPlatform}/${name}`),
	]) {
		const target = path.join(out, asset);
		if (!exists(target) || !fs.lstatSync(target).isFile()) {
			refuse(`[build-server] native dictation asset missing or not a regular file: ${asset}`);
		}
		requiredAssetCount++;
	}
	for (const pkg of ["sherpa-onnx-node", sherpaPlatform]) {
		const stat = fs.lstatSync(path.join(outModules, pkg), { throwIfNoEntry: false });
		if (!stat || !stat.isDirectory() || stat.isSymbolicLink()) {
			refuse(`[build-server] REFUSING: node_modules/${pkg} is not a real directory; installer link flattening would break its sibling lookup.`);
		}
	}

	return {
		curatedEntries: fs.readdirSync(out).sort(),
		requiredAssetCount,
	};
}

function refuseIfSymlink(target) {
	if (fs.lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink()) {
		console.error(`[build-server] REFUSING: symlinked output path: ${target}`);
		process.exit(1);
	}
}

function copyMatchingFiles(fromDir, toDir, predicate) {
	fs.mkdirSync(toDir, { recursive: true });
	for (const entry of fs.readdirSync(fromDir, { withFileTypes: true })) {
		if (!entry.isFile() || !predicate(entry.name)) continue;
		fs.copyFileSync(path.join(fromDir, entry.name), path.join(toDir, entry.name));
	}
}

async function runBuildServer() {

// Refuse symlinked dist/ or dist/server/ before wiping OUT.
refuseIfSymlink(path.join(ROOT, "dist"));
refuseIfSymlink(OUT);
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

// 1) Bundle packages/server/src/index.ts → dist/server/index.js
const serverEntry = path.join(ROOT, "packages", "server", "src", "index.ts");
const externalNpmOnly = {
	name: "external-npm-only",
	setup(build) {
		build.onResolve({ filter: /.*/ }, (args) => {
			if (args.kind === "entry-point") return null;
			if (args.path.startsWith(".") || args.path.startsWith("/") || args.path.startsWith("@brainharness/")) {
				return null; // bundle workspace packages and local files
			}
			if (/^[a-zA-Z]:[\\/]/.test(args.path)) return null;
			return { path: args.path, external: true };
		});
	},
};

if (exists(serverEntry)) {
	await esbuild.build({
		entryPoints: [serverEntry],
		bundle: true,
		platform: "node",
		format: "esm",
		target: "node22",
		outfile: path.join(OUT, "index.js"),
		plugins: [externalNpmOnly],
		banner: {
			js: 'import { createRequire as __lhCreateRequire } from "node:module"; const require = __lhCreateRequire(import.meta.url);',
		},
		logLevel: "info",
	});
} else if (ASSETS_ONLY) {
	console.warn("[build-server] WARN: packages/server/src/index.ts missing — skipping esbuild bundle (--assets-only).");
} else {
	console.error("[build-server] packages/server/src/index.ts missing — cannot bundle standalone server.");
	process.exit(1);
}

// 2) Built web client: packages/app/dist/ → dist/server/web/
const webFrom = path.join(ROOT, "packages", "app", "dist");
const webTo = path.join(OUT, "web");
if (exists(webFrom)) {
	copyTree(webFrom, webTo);
} else if (ASSETS_ONLY) {
	console.warn("[build-server] WARN: packages/app/dist/ missing — skipping web client copy (--assets-only).");
	fs.mkdirSync(webTo, { recursive: true });
} else {
	console.error("[build-server] packages/app/dist/ missing — build packages/app first.");
	process.exit(1);
}

// 3) Minimal server package.json + core-plugins.json + core-plugins/
const rootPkg = readJson(path.join(ROOT, "package.json"));
fs.writeFileSync(
	path.join(OUT, "package.json"),
	JSON.stringify({
		name: rootPkg.name,
		version: rootPkg.version,
		private: true,
		type: "module",
		license: rootPkg.license,
	}, null, "\t") + "\n",
);
fs.copyFileSync(path.join(ROOT, "core-plugins.json"), path.join(OUT, "core-plugins.json"));

const coreFrom = path.join(ROOT, "core-plugins");
const coreTo = path.join(OUT, "core-plugins");
try {
	validateCorePackages(ROOT, coreFrom);
	copyTree(coreFrom, coreTo);
	validateCorePackages(ROOT, coreTo);
} catch (error) {
	if (ASSETS_ONLY) {
		console.warn("[build-server] WARN: core-plugins/ missing or invalid — skipping core plugin copy (--assets-only):", error.message);
	} else {
		console.error("[build-server] REFUSING: Core plugin payload is missing or unsafe. Run npm run plugins:build-core.", error);
		process.exit(1);
	}
}

// 4) Runtime native plugin loader (deliberately outside the server bundle).
fs.mkdirSync(path.join(OUT, "scripts"), { recursive: true });
fs.copyFileSync(path.join(ROOT, "scripts", "plugin-loader.cjs"), path.join(OUT, "scripts", "plugin-loader.cjs"));

// 5) Prompts: system-prompt.md + prompts/**/* → dist/server/prompts/
const promptsOut = path.join(OUT, "prompts");
fs.mkdirSync(promptsOut, { recursive: true });
fs.copyFileSync(
	path.join(ROOT, "packages", "core", "src", "agent", "system-prompt.md"),
	path.join(promptsOut, "system-prompt.md"),
);
copyTree(path.join(ROOT, "packages", "core", "src", "agent", "prompts"), promptsOut);

// 6) Unbundled worker scripts → dist/server/workers/
copyMatchingFiles(
	path.join(ROOT, "packages", "core", "src", "agent", "image-processing"),
	path.join(OUT, "workers", "image-processing"),
	(name) => /\.mjs$/.test(name) || name === "LICENSE",
);
copyMatchingFiles(
	path.join(ROOT, "packages", "server", "src", "runtime", "local-stt"),
	path.join(OUT, "workers", "local-stt"),
	(name) => /\.cjs$/.test(name),
);
copyMatchingFiles(
	path.join(ROOT, "packages", "server", "src", "runtime", "session-query"),
	path.join(OUT, "workers", "session-query"),
	(name) => /\.cjs$/.test(name),
);

// 7) Complete portable plugin-authoring skill + static ZIP under dist/server/web/plugin-authoring/
buildPluginAuthoring({ root: ROOT, standalone: true });

// 8) Stage runtime node_modules/ closure (REAL directories, never symlinks).
const serverPkgPath = path.join(ROOT, "packages", "server", "package.json");
const serverPkg = exists(serverPkgPath) ? readJson(serverPkgPath) : {};
const SKIP_PACKAGES = new Set(["electron"]);

const seedDeps = new Set([
	"@earendil-works/pi-ai",
	"@earendil-works/pi-agent-core",
	"effect",
	"@effect/platform-node",
	"@effect/platform-node-shared",
	"typebox",
	"zod",
	"jose",
	"undici",
	"nanoid",
	"pdfjs-dist",
	"@napi-rs/canvas",
	"@silvia-odwyer/photon-node",
	"@resvg/resvg-js",
	"sherpa-onnx-node",
	"@modelcontextprotocol/sdk",
	"@mozilla/readability",
	"linkedom",
	"turndown",
	"puppeteer-core",
	"tokenlens",
	"katex",
	"mdast-util-from-markdown",
	"mdast-util-math",
	"micromark-extension-math",
	"d3-force",
	"gcp-metadata",
	"json-bigint",
	"bignumber.js",
	...Object.keys(serverPkg.dependencies ?? {}),
]);

// Include installed platform-specific optional sibling packages explicitly.
for (const [scope, prefix] of [["@napi-rs", "canvas-"], ["@resvg", "resvg-js-"]]) {
	const dir = path.join(ROOT_MODULES, scope);
	if (!exists(dir)) continue;
	for (const name of fs.readdirSync(dir)) {
		if (name.startsWith(prefix)) seedDeps.add(`${scope}/${name}`);
	}
}
if (exists(ROOT_MODULES)) {
	for (const name of fs.readdirSync(ROOT_MODULES)) {
		if (name.startsWith("sherpa-onnx-")) seedDeps.add(name);
	}
}

function isWorkspacePackage(name) {
	return name.startsWith("@brainharness/");
}

function resolvePackageDir(name, searchStart) {
	let current = searchStart;
	for (;;) {
		const candidate = path.join(current, "node_modules", name);
		if (exists(path.join(candidate, "package.json"))) return candidate;
		if (current === ROOT) return null;
		const parent = path.dirname(current);
		if (parent === current) return null;
		current = parent;
	}
}

const copiedRealDirs = new Set();
const queued = [];

function enqueuePackage(name, searchStart, optional = false) {
	if (!name || isWorkspacePackage(name) || SKIP_PACKAGES.has(name)) return;
	const resolved = resolvePackageDir(name, searchStart);
	if (!resolved) {
		if (!optional) {
			console.error(`[build-server] REFUSING: required runtime dependency missing: ${name} (from ${searchStart})`);
			process.exit(1);
		}
		return;
	}
	const realDir = fs.realpathSync(resolved);
	if (copiedRealDirs.has(realDir)) return;
	copiedRealDirs.add(realDir);
	queued.push({ name, resolved, realDir });
}

function scanNestedNodeModules(pkgDir) {
	const nestedRoot = path.join(pkgDir, "node_modules");
	if (!exists(nestedRoot) || !fs.statSync(nestedRoot).isDirectory()) return;
	for (const entry of fs.readdirSync(nestedRoot, { withFileTypes: true })) {
		if (entry.name === ".bin") continue;
		const full = path.join(nestedRoot, entry.name);
		if (entry.name.startsWith("@") && entry.isDirectory()) {
			for (const scoped of fs.readdirSync(full, { withFileTypes: true })) {
				if (scoped.name === ".bin") continue;
				const scopedDir = path.join(full, scoped.name);
				if (exists(path.join(scopedDir, "package.json"))) {
					enqueueDepsFromManifest(scopedDir, scopedDir);
					scanNestedNodeModules(scopedDir);
				}
			}
		} else if (exists(path.join(full, "package.json"))) {
			enqueueDepsFromManifest(full, full);
			scanNestedNodeModules(full);
		}
	}
}

function enqueueDepsFromManifest(pkgDir, searchStart) {
	const manifestPath = path.join(pkgDir, "package.json");
	if (!exists(manifestPath)) return;
	const manifest = readJson(manifestPath);
	for (const dep of Object.keys(manifest.dependencies ?? {})) {
		enqueuePackage(dep, searchStart, false);
	}
	for (const dep of Object.keys(manifest.optionalDependencies ?? {})) {
		enqueuePackage(dep, searchStart, true);
	}
}

fs.mkdirSync(OUT_MODULES, { recursive: true });
for (const dep of seedDeps) enqueuePackage(dep, ROOT, false);

let copiedTopLevelCount = 0;
while (queued.length > 0) {
	const { name, resolved, realDir } = queued.shift();
	const relFromRootModules = path.relative(ROOT_MODULES, resolved);
	const isTopLevel =
		!path.isAbsolute(relFromRootModules) &&
		!relFromRootModules.startsWith("..") &&
		relFromRootModules === path.join(...name.split("/"));

	if (isTopLevel) {
		const dest = path.join(OUT_MODULES, name);
		fs.mkdirSync(path.dirname(dest), { recursive: true });
		copyTree(realDir, dest, {
			dereference: true,
			filter: (src) => {
				const base = path.basename(src);
				if (base === ".bin") return false;
				return true;
			},
		});
		copiedTopLevelCount++;
	}

	enqueueDepsFromManifest(realDir, resolved);
	scanNestedNodeModules(resolved);
}

console.log(`[build-server] staged ${copiedTopLevelCount} top-level runtime packages (${copiedRealDirs.size} total resolved) into dist/server/node_modules`);

// 9–10) Safety refusals + runtime asset sanity verification
let verified;
try {
	verified = verifyServerPayload({ root: ROOT, out: OUT, assetsOnly: ASSETS_ONLY });
} catch (error) {
	console.error(error instanceof Error ? error.message : String(error));
	process.exit(1);
}
console.log(`[build-server] curated payload roots (${verified.curatedEntries.length}): ${verified.curatedEntries.join(", ")}`);
console.log(`[build-server] verified ${verified.requiredAssetCount} required runtime files`);
console.log("[build-server] server payload ready:", OUT);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
	await runBuildServer();
}
