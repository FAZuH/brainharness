/** Policy regressions for scripts/build-server.mjs runtime payload assembly and safety refusals. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const script = readFileSync(new URL("../scripts/build-server.mjs", import.meta.url), "utf8");

describe("standalone server build runtime payload policy", () => {
	it("refuses symlinked output roots and skips electron in runtime node_modules", () => {
		assert.match(script, /refuseIfSymlink\(path\.join\(ROOT, "dist"\)\)/);
		assert.match(script, /refuseIfSymlink\(OUT\)/);
		assert.match(script, /const SKIP_PACKAGES = new Set\(\["electron"\]\)/);
		assert.match(script, /dist\/server\/node_modules contains dev electron runtime/);
	});

	it("refuses learner data, secret files, and unexpected repository entries", () => {
		assert.match(script, /dist\/server contains a data\/ directory/);
		assert.match(script, /entry === "auth\.json"/);
		assert.match(script, /chatgpt\|github-copilot\|xai/);
		assert.match(script, /\\\.env\(\$\|\\\.\)/);
		assert.match(script, /dist\/server contains unexpected repository entry/);
	});

	it("stages all required runtime seed dependencies and assets", () => {
		for (const dep of [
			"@earendil-works/pi-ai",
			"@earendil-works/pi-agent-core",
			"pdfjs-dist",
			"@napi-rs/canvas",
			"@silvia-odwyer/photon-node",
			"@resvg/resvg-js",
			"sherpa-onnx-node",
			"gcp-metadata",
			"json-bigint",
			"bignumber.js",
		]) {
			assert.ok(script.includes(`"${dep}"`), `missing seed dependency: ${dep}`);
		}
		for (const asset of [
			"scripts/plugin-loader.cjs",
			"workers/session-query/worker.cjs",
			"workers/image-processing/LICENSE",
			"workers/local-stt/worker.cjs",
			"workers/local-stt/split.cjs",
			"prompts/system-prompt.md",
			"web/plugin-authoring/learnharness-plugins.zip",
			"node_modules/gcp-metadata/build/src/index.js",
			"node_modules/json-bigint/lib/parse.js",
			"node_modules/bignumber.js/bignumber.js",
		]) {
			assert.ok(script.includes(asset), `missing required asset check: ${asset}`);
		}
	});

	it("verifies native platform packages are real directories, never symlinks", () => {
		assert.match(script, /for \(const \[scope, name\] of \[\["@napi-rs", "canvas"\], \["@resvg", "resvg-js"\]\]\)/);
		assert.match(script, /!stat\.isDirectory\(\) \|\| stat\.isSymbolicLink\(\)/);
		assert.match(script, /for \(const pkg of \["sherpa-onnx-node", sherpaPlatform\]\)/);
	});
});
