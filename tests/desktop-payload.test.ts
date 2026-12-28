/** Run the real server payload verifier and plugin-authoring builder in throwaway fixtures. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { createPluginHost } from "../packages/server/src/runtime/plugin-host.ts";
import { createPluginSmokeFixture } from "../scripts/smoke-plugin-runtime.mjs";
import { AUTHORING_EXAMPLES, buildPluginAuthoring } from "../scripts/build-plugin-authoring.mjs";
import { validateCorePackages } from "../scripts/build-core-plugins.mjs";
import { verifyServerPayload } from "../scripts/build-server.mjs";
import { seedAuthoringReferenceFixture } from "./helpers/plugin-authoring-fixture.ts";

const OUT_REL = path.join("dist", "server");
const PROMPT = path.join("prompts", "system-prompt.md");
const SESSION_QUERY_ASSETS = ["worker.cjs", "sqlite.cjs", "grep.cjs"].map((file) => path.join("workers", "session-query", file));
const NATIVE_VARIANT = `${process.platform}-${process.arch}${process.platform === "win32" ? "-msvc" : process.platform === "linux" ? "-gnu" : ""}`;
const CANVAS_BINARY = `node_modules/@napi-rs/canvas-${NATIVE_VARIANT}/skia.${NATIVE_VARIANT}.node`;
const RESVG_BINARY = `node_modules/@resvg/resvg-js-${NATIVE_VARIANT}/resvgjs.${NATIVE_VARIANT}.node`;
const SHERPA_PLATFORM = `sherpa-onnx-${process.platform === "win32" ? "win" : process.platform}-${process.arch}`;
const SHERPA_LIBS = process.platform === "win32"
	? ["onnxruntime_providers_shared.dll", "onnxruntime.dll", "sherpa-onnx-c-api.dll", "sherpa-onnx-cxx-api.dll"]
	: ["libonnxruntime", "libsherpa-onnx-c-api", "libsherpa-onnx-cxx-api"].map((name) => `${name}.${process.platform === "darwin" ? "dylib" : "so"}`);
const AUTHORING_DOCS = [
	"plugin-authoring.md", "plugin-architecture.md", "plugin-question-contract.md",
	"plugin-problem-contract.md", "plugin-session-extension-contract.md", "plugin-tree-contract.md",
	"plugin-view-context.md", "dialog-overlay-contract.md", "plugin-examples.md",
];

function withPayload(test: (fixture: {
	root: string;
	out: string;
	write: (relative: string, content?: string) => void;
	verify: (opts?: { assetsOnly?: boolean }) => ReturnType<typeof verifyServerPayload>;
}) => void) {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "lh-payload-test-"));
	const out = path.join(root, OUT_REL);
	const write = (relative: string, content = "fixture") => {
		const target = path.join(root, relative);
		fs.mkdirSync(path.dirname(target), { recursive: true });
		fs.writeFileSync(target, content);
	};
	try {
		write(path.join(OUT_REL, "index.js"));
		write(path.join(OUT_REL, "package.json"), JSON.stringify({ name: "brainharness", version: "0.4.1", type: "module" }));
		write(path.join(OUT_REL, "core-plugins.json"), fs.readFileSync(new URL("../core-plugins.json", import.meta.url), "utf8"));
		write(path.join(OUT_REL, "scripts", "plugin-loader.cjs"), "exports.load = () => {};\n");
		write(path.join(OUT_REL, "web", "plugin-authoring", "learnharness-plugins.zip"));
		write(path.join(OUT_REL, PROMPT));
		write(path.join(OUT_REL, "workers", "image-processing", "LICENSE"));
		for (const file of ["resize-worker.mjs", "learner-image-worker.mjs"]) {
			write(path.join("packages/core/src/agent/image-processing", file));
			write(path.join(OUT_REL, "workers/image-processing", file));
		}
		for (const file of [
			"teacher/20-teaching.md", "prober/10-probe-doctrine.md",
			"practice/00-base.md", "shared/10-voice.md",
			"side-chat/00-base.md", "side-chat/90-style.md",
		]) {
			write(path.join("packages/core/src/agent/prompts", file));
			write(path.join(OUT_REL, "prompts", file));
		}
		for (const file of [
			"node_modules/pdfjs-dist/standard_fonts/FoxitFixed.pfb",
			"node_modules/@puppeteer/browsers/lib/browser-data/browser-data.js",
			"node_modules/@earendil-works/pi-ai/dist/providers/data/google.json",
		]) {
			write(file);
			write(path.join(OUT_REL, file));
		}
		for (const file of [
			"node_modules/pdfjs-dist/legacy/build/pdf.mjs", "node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs",
			...["jbig2.wasm", "openjpeg.wasm", "qcms_bg.wasm", "jbig2_nowasm_fallback.js", "openjpeg_nowasm_fallback.js"].map((name) => `node_modules/pdfjs-dist/wasm/${name}`),
			...["package.json", "index.js", "js-binding.js", "geometry.js", "load-image.js"].map((name) => `node_modules/@napi-rs/canvas/${name}`),
			...["package.json", "index.js", "js-binding.js"].map((name) => `node_modules/@resvg/resvg-js/${name}`),
			...SESSION_QUERY_ASSETS,
			...["package.json", "photon_rs.js", "photon_rs_bg.wasm"].map((name) => `node_modules/@silvia-odwyer/photon-node/${name}`),
			...["load", "github-copilot", "xai", "device-code", "trusted-url"].map((name) => `node_modules/@earendil-works/pi-ai/dist/auth/oauth/${name}.js`),
			"node_modules/@earendil-works/pi-ai/dist/utils/sleep.js",
			"node_modules/gcp-metadata/package.json", "node_modules/gcp-metadata/build/src/index.js", "node_modules/gcp-metadata/build/src/gcp-residency.js",
			"node_modules/json-bigint/package.json", "node_modules/json-bigint/index.js", "node_modules/json-bigint/lib/parse.js", "node_modules/json-bigint/lib/stringify.js",
			"node_modules/bignumber.js/package.json", "node_modules/bignumber.js/bignumber.js",
		]) write(path.join(OUT_REL, file));
		for (const binary of [CANVAS_BINARY, RESVG_BINARY]) {
			const manifest = path.join(path.dirname(binary), "package.json");
			const metadata = JSON.stringify({ main: path.basename(binary) });
			write(manifest, metadata);
			write(path.join(OUT_REL, manifest), metadata);
			write(path.join(OUT_REL, binary));
		}
		for (const file of ["worker.cjs", "split.cjs"]) write(path.join(OUT_REL, "workers/local-stt", file));
		for (const file of [
			"package.json", "addon.js", "addon-static-import.js", "sherpa-onnx.js", "audio-tagg.js", "keyword-spotter.js",
			"non-streaming-asr.js", "non-streaming-speaker-diarization.js", "non-streaming-speech-denoiser.js", "non-streaming-tts.js",
			"online-speech-denoiser.js", "punctuation.js", "resampler.js", "speaker-identification.js", "spoken-language-identification.js",
			"streaming-asr.js", "types.js", "vad.js",
		]) write(path.join(OUT_REL, "node_modules/sherpa-onnx-node", file));
		for (const file of ["package.json", "sherpa-onnx.node", ...SHERPA_LIBS]) write(path.join(OUT_REL, "node_modules", SHERPA_PLATFORM, file));
		test({
			root,
			out,
			write,
			verify: (opts) => verifyServerPayload({ root, out, ...opts }),
		});
	} finally {
		fs.rmSync(root, { recursive: true, force: true });
	}
}

function withAuthoringFixture(test: (root: string, write: (relative: string, content?: string) => void) => void) {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "lh-authoring-payload-"));
	const write = (relative: string, content = "fixture") => {
		const target = path.join(root, relative);
		fs.mkdirSync(path.dirname(target), { recursive: true });
		fs.writeFileSync(target, content);
	};
	try {
		seedAuthoringReferenceFixture(root);
		write("package.json", JSON.stringify({ version: "0.4.1" }));
		write("LICENSE", "AGPL-3.0-only fixture");
		write("scripts/install-plugin-local.mjs", fs.readFileSync(new URL("../scripts/install-plugin-local.mjs", import.meta.url), "utf8"));
		write("scripts/build-plugin-types.mjs", `import fs from 'node:fs'; import path from 'node:path'; fs.mkdirSync(process.argv[2], {recursive:true}); fs.writeFileSync(path.join(process.argv[2], 'index.d.ts'), 'export interface Example {}'); fs.writeFileSync(path.join(process.argv[2], 'package.json'), JSON.stringify({version:'1.0.0'}));`);
		write("public/plugin-loader.js", "export {};\n");
		for (const file of AUTHORING_DOCS) {
			write(path.join("docs", file), fs.readFileSync(new URL(`../docs/${file}`, import.meta.url), "utf8"));
		}
		for (const id of AUTHORING_EXAMPLES) {
			write(`examples/plugins/${id}/README.md`, fs.readFileSync(new URL(`../examples/plugins/${id}/README.md`, import.meta.url), "utf8"));
			write(`examples/plugins/${id}/dist/manifest.json`, JSON.stringify({ apiVersion: 1, id, name: id, version: "1.0.0", minAppVersion: "0.3.7", main: "main.js" }));
			write(`examples/plugins/${id}/dist/main.js`, "export function activate() {};");
		}
		for (const file of ["SKILL.md", "README.md"]) write(`skills/learnharness-plugins/${file}`, fs.readFileSync(new URL(`../skills/learnharness-plugins/${file}`, import.meta.url), "utf8"));
		test(root, write);
	} finally {
		fs.rmSync(root, { recursive: true, force: true });
	}
}

describe("desktop server payload (dist/server)", () => {
	it("refuses missing native dictation worker, addon or runtime library", () => {
		for (const asset of ["workers/local-stt/worker.cjs", `node_modules/${SHERPA_PLATFORM}/sherpa-onnx.node`, `node_modules/${SHERPA_PLATFORM}/${SHERPA_LIBS[0]}`]) {
			withPayload(({ out, verify }) => {
				fs.rmSync(path.join(out, asset));
				assert.throws(() => verify(), /native dictation asset missing/);
			});
		}
	});

	it("refuses symlinked sherpa or native canvas/resvg sibling directories", () => {
		for (const pkg of ["sherpa-onnx-node", SHERPA_PLATFORM, `@napi-rs/canvas-${NATIVE_VARIANT}`]) {
			withPayload(({ root, out, verify }) => {
				const target = path.join(out, "node_modules", pkg);
				const real = path.join(root, "moved-pkg");
				fs.renameSync(target, real);
				fs.symlinkSync(real, target, "junction");
				assert.throws(() => verify(), /REFUSING:.*is not a real directory/);
			});
		}
	});

	it("refuses symlinked dist/server output path before wiping", () => {
		const root = fs.mkdtempSync(path.join(os.tmpdir(), "lh-symlink-payload-"));
		const real = path.join(root, "real-out");
		const dist = path.join(root, "dist");
		try {
			fs.mkdirSync(real, { recursive: true });
			fs.mkdirSync(dist, { recursive: true });
			fs.mkdirSync(path.join(root, "scripts"), { recursive: true });
			fs.copyFileSync(new URL("../scripts/build-server.mjs", import.meta.url), path.join(root, "scripts/build-server.mjs"));
			fs.copyFileSync(new URL("../scripts/build-core-plugins.mjs", import.meta.url), path.join(root, "scripts/build-core-plugins.mjs"));
			fs.copyFileSync(new URL("../scripts/build-plugin-authoring.mjs", import.meta.url), path.join(root, "scripts/build-plugin-authoring.mjs"));
			fs.mkdirSync(path.join(root, "packages"), { recursive: true });
			fs.symlinkSync(path.resolve("packages/schema"), path.join(root, "packages/schema"), "junction");
			fs.symlinkSync(real, path.join(dist, "server"), "junction");
			fs.symlinkSync(path.resolve("node_modules"), path.join(root, "node_modules"), "junction");
			const result = spawnSync(process.execPath, [path.join(root, "scripts/build-server.mjs"), "--assets-only"], { cwd: root, encoding: "utf8", timeout: 10_000 });
			assert.equal(result.status, 1);
			assert.match(String(result.stderr), /REFUSING: symlinked output path/);
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});

	it("ships no-build examples that the fixed-dist host discovers without evaluating code", async () => {
		const root = fs.mkdtempSync(path.join(os.tmpdir(), "lh-example-layout-"));
		const directory = path.join(root, "plugins");
		fs.cpSync(path.resolve("examples/plugins"), directory, { recursive: true });
		const { version: appVersion } = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
		const host = createPluginHost({ directory, appVersion, createServices() { throw Error("disabled examples must not create services"); } });
		try {
			await host.initialize();
			assert.deepEqual(host.list().map(plugin => [plugin.id, plugin.status]), [...AUTHORING_EXAMPLES].sort().map(id => [id, "disabled"]));
			for (const plugin of host.list()) {
				assert.ok(fs.existsSync(path.join(directory, plugin.id, "dist", "manifest.json")));
				assert.equal(fs.existsSync(path.join(directory, plugin.id, "manifest.json")), false);
			}
		} finally { await host.dispose(); fs.rmSync(root, { recursive: true, force: true }); }
	});

	it("seeds packaged smoke fixtures with code in dist and persistent data beside it", async () => {
		const home = fs.mkdtempSync(path.join(os.tmpdir(), "lh-smoke-layout-"));
		const pluginRoot = createPluginSmokeFixture(home);
		const directory = path.join(home, "data", "plugins");
		const host = createPluginHost({ directory, appVersion: "0.4.1", createServices() { throw Error("disabled smoke fixtures must not activate"); } });
		try {
			await host.initialize();
			assert.deepEqual(host.list().map(plugin => [plugin.id, plugin.status]), [["native-smoke", "disabled"], ["native-smoke-picker-settings", "disabled"]]);
			assert.equal(fs.readFileSync(path.join(pluginRoot, "data", "private.json"), "utf8"), '{"private":true}\n');
			assert.equal(fs.existsSync(path.join(pluginRoot, "dist", "data")), false);
			assert.equal(fs.existsSync(path.join(pluginRoot, "data", "activated.txt")), false);
		} finally { await host.dispose(); fs.rmSync(home, { recursive: true, force: true }); }
	});

	it("ships complete standalone authoring docs with self-contained relative links and heading anchors", () => {
		withAuthoringFixture((root) => {
			buildPluginAuthoring({ root, standalone: true });
			const out = path.join(root, OUT_REL);
			const authoring = path.join(out, "plugin-authoring");
			for (const asset of [
				"plugin-authoring/docs/plugin-authoring.md",
				"plugin-authoring/docs/plugin-question-contract.md",
				"plugin-authoring/docs/plugin-session-extension-contract.md",
				"plugin-authoring/docs/plugin-tree-contract.md",
				"plugin-authoring/types/index.d.ts",
				"plugin-authoring/examples/plugins/hello-plugin/dist/manifest.json",
				"plugin-authoring/examples/plugins/hello-plugin/dist/main.js",
				"plugin-authoring/SKILL.md",
				"plugin-authoring/README.md",
				"plugin-authoring/bundle.json",
				"plugin-authoring/tools/install-plugin-local.mjs",
				"plugin-authoring/docs/plugin-api/README.md",
				"plugin-authoring/plugins/flashcards/src/backend.cjs",
				"plugin-authoring/plugins/ui-showcase/src/gallery.ts",
				"web/plugin-authoring/learnharness-plugins.zip",
			]) {
				assert.ok(fs.existsSync(path.join(out, asset)), asset);
			}
			assert.equal(fs.existsSync(path.join(authoring, "docs/archive")), false);
			const files = [...AUTHORING_DOCS.map(file => `docs/${file}`), ...fs.readdirSync(path.join(authoring, "docs/plugin-api")).map(file => `docs/plugin-api/${file}`), "SKILL.md", "README.md"];
			const headings = (text: string) => {
				const seen = new Map<string, number>();
				return [...text.matchAll(/^#{1,6} (.+)$/gm)].map(([, heading]) => {
					assert.ok(heading);
					const slug = heading.toLowerCase().replace(/[^\p{L}\p{N}\p{M}_\- ]/gu, "").replace(/ /g, "-");
					const count = seen.get(slug) ?? 0;
					seen.set(slug, count + 1);
					return count ? `${slug}-${count}` : slug;
				});
			};
			for (const file of files) {
				const from = path.join(authoring, file);
				assert.ok(fs.existsSync(from), `missing authoring document: ${file}`);
				const text = fs.readFileSync(from, "utf8");
				for (const [, href] of text.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)) {
					assert.ok(href);
					if (/^[a-z][a-z\d+.-]*:/i.test(href)) continue;
					const [relative, fragment] = href.split("#");
					const target = relative ? path.resolve(path.dirname(from), relative) : from;
					assert.ok(!path.relative(authoring, target).startsWith(".."), `${file}: link escapes authoring bundle: ${href}`);
					assert.ok(fs.existsSync(target), `${file}: missing link target: ${href}`);
					if (fragment) assert.ok(headings(fs.readFileSync(target, "utf8")).includes(decodeURIComponent(fragment)), `${file}: missing heading: ${href}`);
				}
			}
		});
	});

	it("refuses unexpected repository entries and dev electron runtime", () => {
		for (const entry of ["AGENTS.md", "app", "components", "docs", "electron", "packages", "plugins", "tests"]) {
			withPayload(({ write, verify }) => {
				write(path.join(OUT_REL, entry, "fixture.ts"));
				assert.throws(() => verify(), new RegExp(`REFUSING: dist/server contains unexpected repository entry: ${entry}`));
			});
		}
		withPayload(({ write, verify }) => {
			write(path.join(OUT_REL, "node_modules/electron/dist/electron"));
			assert.throws(() => verify(), /REFUSING: dist\/server\/node_modules contains dev electron runtime/);
		});
	});

	it("accepts a clean payload and is idempotent", () => {
		withPayload(({ verify }) => {
			for (let i = 0; i < 2; i++) {
				const result = verify();
				assert.ok(result.requiredAssetCount > 0);
				assert.ok(result.curatedEntries.includes("index.js"));
			}
		});
	});

	it("refuses leaked developer data or keys", () => {
		for (const leaked of ["data/chat.json", "auth.json", ".env", ".env.local"]) {
			withPayload(({ write, verify }) => {
				write(path.join(OUT_REL, leaked));
				assert.throws(() => verify(), /REFUSING/);
			});
		}
	});

	it("refuses user data accidentally placed inside a Core plugin", () => {
		const root = fs.mkdtempSync(path.join(os.tmpdir(), "lh-core-payload-"));
		const write = (relative: string, content = "fixture") => {
			const target = path.join(root, relative);
			fs.mkdirSync(path.dirname(target), { recursive: true });
			fs.writeFileSync(target, content);
		};
		try {
			write("package.json", JSON.stringify({ version: "0.4.1" }));
			write("core-plugins.json", fs.readFileSync(new URL("../core-plugins.json", import.meta.url), "utf8"));
			for (const id of JSON.parse(fs.readFileSync(new URL("../core-plugins.json", import.meta.url), "utf8")) as string[]) {
				write(`core-plugins/${id}/manifest.json`, JSON.stringify({ apiVersion: 1, id, name: id, version: "1.0.0", minAppVersion: "0.4.1", main: "main.js" }));
				write(`core-plugins/${id}/main.js`, "export function activate() {};");
			}
			write("core-plugins/flashcards/data/private.json");
			assert.throws(() => validateCorePackages(root, path.join(root, "core-plugins")), /Unexpected Core plugin file|data/);
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});

	it("refuses missing or extra Core packages instead of shipping an incomplete/stale set", () => {
		for (const mode of ["missing", "extra"]) {
			const root = fs.mkdtempSync(path.join(os.tmpdir(), "lh-core-set-"));
			const write = (relative: string, content = "fixture") => {
				const target = path.join(root, relative);
				fs.mkdirSync(path.dirname(target), { recursive: true });
				fs.writeFileSync(target, content);
			};
			try {
				write("package.json", JSON.stringify({ version: "0.4.1" }));
				write("core-plugins.json", fs.readFileSync(new URL("../core-plugins.json", import.meta.url), "utf8"));
				for (const id of JSON.parse(fs.readFileSync(new URL("../core-plugins.json", import.meta.url), "utf8")) as string[]) {
					write(`core-plugins/${id}/manifest.json`, JSON.stringify({ apiVersion: 1, id, name: id, version: "1.0.0", minAppVersion: "0.4.1", main: "main.js" }));
					write(`core-plugins/${id}/main.js`, "export function activate() {};");
				}
				if (mode === "missing") fs.rmSync(path.join(root, "core-plugins", "flashcards"), { recursive: true });
				else write("core-plugins/ui-showcase/main.js");
				assert.throws(() => validateCorePackages(root, path.join(root, "core-plugins")));
			} finally {
				fs.rmSync(root, { recursive: true, force: true });
			}
		}
	});

	it("refuses missing runtime assets, including files discovered from source and native manifests", () => {
		for (const asset of [
			"index.js",
			PROMPT,
			"prompts/side-chat/90-style.md",
			"prompts/shared/10-voice.md",
			"web/plugin-authoring/learnharness-plugins.zip",
			...["jbig2.wasm", "openjpeg.wasm", "qcms_bg.wasm"].map((file) => `node_modules/pdfjs-dist/wasm/${file}`),
			"node_modules/pdfjs-dist/standard_fonts/FoxitFixed.pfb",
			"workers/image-processing/learner-image-worker.mjs",
			...SESSION_QUERY_ASSETS,
			"node_modules/@silvia-odwyer/photon-node/photon_rs_bg.wasm",
			"node_modules/@earendil-works/pi-ai/dist/providers/data/google.json",
			CANVAS_BINARY,
		].map((file) => path.normalize(file))) {
			withPayload(({ out, verify }) => {
				fs.rmSync(path.join(out, asset));
				assert.throws(
					() => verify(),
					(err: unknown) => err instanceof Error && err.message.includes("runtime asset missing") && err.message.includes(asset),
				);
			});
		}
	});
});
