import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { withCaseServer } from "./lib/env.mjs";
import { baseUrl, call, request } from "./lib/http.mjs";
import { assertJsonResponse } from "./lib/normalize.mjs";

const ENABLED = process.env.CONTRACT_SERVER_KIND === "blood" && process.env.CONTRACT_SPAWNED === "1";
const skip = !ENABLED;
const BASE = ENABLED ? baseUrl() : undefined;

const PLUGIN_UNAVAILABLE = { error: "Plugin support is not available" };
const LOCAL_STT_UNAVAILABLE = { error: "Local speech-to-text is not available" };
const LOCAL_STT_STATUS = {
	model: {
		state: "missing",
		id: "parakeet-tdt-0.6b-v3-int8",
		label: "Parakeet v3",
		totalBytes: 0,
		error: "Local speech-to-text is not available",
	},
};

test("dropped plugin and local-STT reads return empty or missing shapes", { skip }, async () => {
	const plugins = await call(BASE, "GET", "/api/plugins");
	assertJsonResponse(plugins);
	assert.deepEqual(plugins.body, { plugins: [], directory: "", conflicts: [] });

	const catalog = await call(BASE, "GET", "/api/plugin-catalog");
	assertJsonResponse(catalog);
	assert.deepEqual(catalog.body, { offers: [] });

	const update = await call(BASE, "GET", "/api/plugin-catalog/nope/update");
	assertJsonResponse(update);
	assert.deepEqual(update.body, { version: null, source: "core" });

	const local = await call(BASE, "GET", "/api/stt/local");
	assertJsonResponse(local);
	assert.deepEqual(local.body, LOCAL_STT_STATUS);
});

test("dropped plugin actions return not-available errors", { skip }, async () => {
	await withCaseServer("dropped-plugins", {}, async (server) => {
		const base = server.url;
		const cases = [
			["POST", "/api/plugins", { action: "refresh" }, 404],
			["PUT", "/api/plugins", { enabled: false }, 503],
			["PUT", "/api/plugins/nope", { enabled: true }, 404],
			["GET", "/api/plugins/nope/assets/x.js", undefined, 404],
			["POST", "/api/plugins/nope/call", { operation: "x" }, 404],
			["GET", "/api/plugin-catalog/nope", undefined, 404],
			["POST", "/api/plugin-catalog/nope", {}, 404],
			["DELETE", "/api/plugin-catalog/nope", undefined, 404],
			["GET", "/api/plugin-catalog/nope/image", undefined, 404],
			["PUT", "/api/plugin-catalog/nope/update", { automaticUpdates: true }, 404],
			["POST", "/api/plugin-catalog/nope/update", {}, 404],
		];
		for (const [method, pathname, body, status] of cases) {
			const response = await call(base, method, pathname, { body });
			assertJsonResponse(response, status);
			assert.deepEqual(response.body, PLUGIN_UNAVAILABLE, `${method} ${pathname}`);
		}

		const document = await request(`${base}/api/plugins/nope/documents/markdown`, {
			method: "POST",
			headers: { "content-type": "multipart/form-data; boundary=x" },
			body: "x",
		});
		assertJsonResponse(document, 404);
		assert.deepEqual(document.body, PLUGIN_UNAVAILABLE);
	});
});

test("dropped local STT and parakeet routes return not-available errors", { skip }, async () => {
	await withCaseServer("dropped-stt", {}, async (server) => {
		const base = server.url;

		for (const method of ["POST", "DELETE"]) {
			const response = await call(base, method, "/api/stt/local/model");
			assertJsonResponse(response, 503);
			assert.deepEqual(response.body, LOCAL_STT_UNAVAILABLE);
		}

		const parakeet = await request(`${base}/api/stt/transcribe/parakeet`, {
			method: "POST",
			headers: { "content-type": "application/octet-stream" },
			body: "x",
		});
		assertJsonResponse(parakeet, 404);
		assert.deepEqual(parakeet.body, { message: "Unknown batch dictation engine." });

		const dictation = await call(base, "PUT", "/api/settings/dictation", { body: { engine: "parakeet" } });
		assertJsonResponse(dictation, 400);
		assert.deepEqual(dictation.body, { error: "Unsupported dictation engine" });
	});
});

test("saved parakeet dictation engine is treated as unset", { skip }, async () => {
	await withCaseServer(
		"dropped-parakeet-settings",
		{
			mutate(instance) {
				const file = path.join(instance.dataDir, "settings.json");
				const settings = JSON.parse(fs.readFileSync(file, "utf8"));
				settings.dictation = { engine: "parakeet", language: "en" };
				fs.writeFileSync(file, JSON.stringify(settings, null, 2));
			},
		},
		async (server) => {
			const response = await call(server.url, "GET", "/api/settings");
			assertJsonResponse(response);
			assert.equal(response.body.dictationEngine, null);
			assert.deepEqual(response.body.settings.dictation, { language: "en" });
		},
	);
});
