import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { withCaseServer } from "./lib/env.mjs";
import { call, getJson } from "./lib/http.mjs";
import { assertJsonResponse, assertKeys } from "./lib/normalize.mjs";

const SPAWNED = process.env.CONTRACT_SPAWNED === "1";
const skip = !SPAWNED;

const CUSTOM_PROVIDER_KEYS = [
	"baseUrl",
	"authMode",
	"models",
	"overrides",
	"manualModels",
	"keyPresent",
	"keySource",
	"keyReuseRequired",
];

function assertEtag(response) {
	const etag = response.headers.get("etag");
	assert.equal(typeof etag, "string");
	assert.match(etag, /^"[^"]+"$/);
	return etag;
}

test("PUT and DELETE /api/keys/:id set and clear a key", { skip }, async () => {
	await withCaseServer("keys", {}, async (server) => {
		const base = server.url;
		const value = "sk-or-v1-abcdefghijklmnopqrstuvwxyz0123456789";

		const saved = await call(base, "PUT", "/api/keys/OPENROUTER_API_KEY", { body: { value } });
		assertJsonResponse(saved);
		assertKeys(saved.body, ["status"]);
		assertKeys(saved.body.status, ["id", "info", "present", "masked", "source", "shadowedByEnv"]);
		assert.equal(saved.body.status.id, "OPENROUTER_API_KEY");
		assert.equal(saved.body.status.info, null);
		assert.equal(saved.body.status.present, true);
		assert.equal(saved.body.status.masked, "…6789 (45 chars)");
		assert.equal(saved.body.status.source, "file");
		assert.equal(saved.body.status.shadowedByEnv, false);

		const listed = await call(base, "GET", "/api/keys");
		assertJsonResponse(listed);
		const key = listed.body.keys.find((entry) => entry.id === "OPENROUTER_API_KEY");
		assert.ok(key);
		assert.equal(key.present, true);
		assert.equal(key.masked, "…6789 (45 chars)");
		assert.equal(key.source, "file");

		const keysBeforeInvalid = await getJson(base, "/api/keys");

		const short = await call(base, "PUT", "/api/keys/OPENROUTER_API_KEY", { body: { value: "bad" } });
		assertJsonResponse(short, 400);
		assert.deepEqual(short.body, {
			error: "OPENROUTER_API_KEY must be at least 12 characters with no whitespace",
		});

		const unknown = await call(base, "PUT", "/api/keys/NOPE", { body: { value: "x" } });
		assertJsonResponse(unknown, 404);
		assert.deepEqual(unknown.body, { error: 'unknown key "NOPE"' });

		const nonString = await call(base, "PUT", "/api/keys/OPENROUTER_API_KEY", { body: { value: 5 } });
		assertJsonResponse(nonString, 400);
		assert.deepEqual(nonString.body, { error: "body must be {value: string}" });

		const malformed = await call(base, "PUT", "/api/keys/OPENROUTER_API_KEY", {
			body: "{bad",
			raw: true,
			headers: { "content-type": "application/json" },
		});
		assertJsonResponse(malformed, 400);
		assert.deepEqual(malformed.body, { error: "body must be JSON" });

		assert.deepEqual(await getJson(base, "/api/keys"), keysBeforeInvalid);

		const deleted = await call(base, "DELETE", "/api/keys/OPENROUTER_API_KEY");
		assertJsonResponse(deleted);
		assert.deepEqual(deleted.body, {});

		const afterDelete = await call(base, "GET", "/api/keys");
		assertJsonResponse(afterDelete);
		assert.equal(afterDelete.body.keys.some((entry) => entry.id === "OPENROUTER_API_KEY"), false);

		const unknownDelete = await call(base, "DELETE", "/api/keys/NOPE");
		assertJsonResponse(unknownDelete, 404);
		assert.deepEqual(unknownDelete.body, { error: 'unknown key "NOPE"' });
		assert.deepEqual(await getJson(base, "/api/keys"), afterDelete.body);
	});
});

test("PUT and DELETE /api/stt/custom-key store the custom transcription key", { skip }, async () => {
	await withCaseServer("stt-custom-key", {}, async (server) => {
		const base = server.url;

		const keyBefore = await getJson(base, "/api/stt/custom-key");
		assert.deepEqual(keyBefore, { keyPresent: false });

		const noUrl = await call(base, "PUT", "/api/stt/custom-key", {
			body: { baseUrl: "http://127.0.0.1:9/v1", key: "abc" },
		});
		assertJsonResponse(noUrl, 409);
		assert.equal(noUrl.headers.get("cache-control"), "no-store");
		assert.deepEqual(noUrl.body, {
			message: "Save the custom transcription URL first, then enter its key.",
		});

		const nonJson = await call(base, "PUT", "/api/stt/custom-key", {
			body: "abc",
			raw: true,
			headers: { "content-type": "text/plain" },
		});
		assertJsonResponse(nonJson, 415);
		assert.deepEqual(nonJson.body, { message: "Expected JSON." });

		const malformed = await call(base, "PUT", "/api/stt/custom-key", {
			body: "{bad",
			raw: true,
			headers: { "content-type": "application/json" },
		});
		assertJsonResponse(malformed, 400);
		assert.deepEqual(malformed.body, { message: "Invalid JSON." });

		const deleteNonJson = await call(base, "DELETE", "/api/stt/custom-key", {
			body: "abc",
			raw: true,
			headers: { "content-type": "text/plain" },
		});
		assertJsonResponse(deleteNonJson, 415);
		assert.deepEqual(deleteNonJson.body, { message: "Expected JSON." });

		assert.deepEqual(await getJson(base, "/api/stt/custom-key"), keyBefore);

		const dictation = await call(base, "PUT", "/api/settings/dictation", {
			body: {
				customBaseUrl: "http://127.0.0.1:9/v1",
				customModel: "whisper-1",
				engine: "custom",
				language: "en",
			},
		});
		assertJsonResponse(dictation);

		const saved = await call(base, "PUT", "/api/stt/custom-key", {
			body: { baseUrl: "http://127.0.0.1:9/v1", key: "secret-key" },
		});
		assertJsonResponse(saved);
		assert.equal(saved.headers.get("cache-control"), "no-store");
		assert.deepEqual(saved.body, { keyPresent: true });

		const present = await call(base, "GET", "/api/stt/custom-key");
		assertJsonResponse(present);
		assert.deepEqual(present.body, { keyPresent: true });

		const deleted = await call(base, "DELETE", "/api/stt/custom-key", {
			body: { baseUrl: "http://127.0.0.1:9/v1" },
		});
		assertJsonResponse(deleted);
		assert.deepEqual(deleted.body, { keyPresent: false });

		const absent = await call(base, "GET", "/api/stt/custom-key");
		assertJsonResponse(absent);
		assert.deepEqual(absent.body, { keyPresent: false });
	});
});

test("POST /api/subscriptions validates controls and reports state", { skip }, async () => {
	await withCaseServer("subscriptions", {}, async (server) => {
		const base = server.url;
		const headers = { "x-learnharness-subscriptions": "1", origin: base };
		const readState = () => getJson(base, "/api/subscriptions", { headers: { "x-learnharness-subscriptions": "1" } });
		const initial = await readState();

		const noOrigin = await call(base, "POST", "/api/subscriptions", {
			body: { providerId: "chatgpt", op: "login" },
			headers: { "x-learnharness-subscriptions": "1" },
		});
		assertJsonResponse(noOrigin, 403);
		assert.deepEqual(noOrigin.body, {
			error: "Subscription controls require a same-origin LearnHarness request.",
		});

		const unknownProvider = await call(base, "POST", "/api/subscriptions", {
			body: { providerId: "nope", op: "login" },
			headers,
		});
		assertJsonResponse(unknownProvider, 400);
		assert.deepEqual(unknownProvider.body, { error: "Unsupported connection." });

		const unknownOp = await call(base, "POST", "/api/subscriptions", {
			body: { providerId: "chatgpt", op: "nope" },
			headers,
		});
		assertJsonResponse(unknownOp, 400);
		assert.deepEqual(unknownOp.body, { error: "Unsupported control." });

		const nonJson = await call(base, "POST", "/api/subscriptions", {
			body: "x",
			raw: true,
			headers: { ...headers, "content-type": "text/plain" },
		});
		assertJsonResponse(nonJson, 415);
		assert.deepEqual(nonJson.body, { error: "Expected JSON." });

		const tooLarge = await call(base, "POST", "/api/subscriptions", {
			body: { providerId: "chatgpt", op: "login", extra: "x".repeat(17000) },
			headers,
		});
		assertJsonResponse(tooLarge, 413);
		assert.deepEqual(tooLarge.body, { error: "Request too large." });

		const invalidCommand = await call(base, "POST", "/api/subscriptions", { body: [], headers });
		assertJsonResponse(invalidCommand, 400);
		assert.deepEqual(invalidCommand.body, { error: "Invalid command." });

		assert.deepEqual(await readState(), initial);

		for (const body of [
			{ providerId: "github-copilot", op: "cancel" },
			{ providerId: "xai", op: "cancel" },
		]) {
			const response = await call(base, "POST", "/api/subscriptions", { body, headers });
			assertJsonResponse(response);
			assert.deepEqual(response.body, {});
			assert.deepEqual(await readState(), initial);
		}

		const disconnect = await call(base, "POST", "/api/subscriptions", {
			body: { providerId: "github-copilot", op: "disconnect" },
			headers,
		});
		assertJsonResponse(disconnect);
		assert.deepEqual(disconnect.body, {});
		const afterDisconnect = await readState();
		const copilotBefore = initial.native.find((entry) => entry.providerId === "github-copilot");
		const copilotAfter = afterDisconnect.native.find((entry) => entry.providerId === "github-copilot");
		assert.ok(copilotAfter.epoch > copilotBefore.epoch);
		assert.equal(copilotAfter.connected, false);
		assert.equal(copilotAfter.pending, false);
		assert.equal(copilotAfter.connectionId, null);
		assert.deepEqual(
			afterDisconnect.native.find((entry) => entry.providerId === "xai"),
			initial.native.find((entry) => entry.providerId === "xai"),
		);
		assert.deepEqual(afterDisconnect.chatgpt, initial.chatgpt);

		const login = await call(base, "POST", "/api/subscriptions", {
			body: { providerId: "chatgpt", op: "login" },
			headers,
		});
		assertJsonResponse(login);
		assert.equal(login.headers.get("cache-control"), "no-store");
		assertKeys(login.body, ["value", "browserAction"]);
		assertKeys(login.body.value, [
			"available",
			"pending",
			"allowBackgroundUse",
			"activeId",
			"accounts",
			"error",
			"catalogError",
		]);
		assert.equal(login.body.value.available, true);
		assert.equal(login.body.value.pending, true);
		assert.equal(login.body.value.allowBackgroundUse, true);
		assert.equal(login.body.value.activeId, null);
		assert.deepEqual(login.body.value.accounts, []);
		assert.equal(login.body.value.error, null);
		assert.equal(login.body.value.catalogError, null);
		assert.match(login.body.browserAction, /^\/api\/subscriptions\/browser\?id=[0-9a-f-]+$/);

		const afterLogin = await readState();
		assert.deepEqual(afterLogin.chatgpt, {
			available: true,
			pending: true,
			allowBackgroundUse: true,
			activeId: null,
			accounts: [],
			error: null,
			catalogError: null,
		});
		assert.deepEqual(afterLogin.native, afterDisconnect.native);

		const cancel = await call(base, "POST", "/api/subscriptions", {
			body: { providerId: "chatgpt", op: "cancel" },
			headers,
		});
		assertJsonResponse(cancel);
		assert.equal(cancel.body.value.pending, false);
		assert.equal(cancel.body.value.error, "ChatGPT sign-in cancelled.");

		const afterCancel = await readState();
		assert.deepEqual(afterCancel.chatgpt, {
			available: true,
			pending: false,
			allowBackgroundUse: true,
			activeId: null,
			accounts: [],
			error: "ChatGPT sign-in cancelled.",
			catalogError: null,
		});
		assert.deepEqual(afterCancel.native, afterDisconnect.native);

		for (const body of [
			{ providerId: "chatgpt", op: "select", accountId: "nope" },
			{ providerId: "chatgpt", op: "logout" },
			{ providerId: "chatgpt", op: "disconnect" },
			{ providerId: "chatgpt", op: "consent", allow: true },
		]) {
			const response = await call(base, "POST", "/api/subscriptions", { body, headers });
			assertJsonResponse(response);
			assert.deepEqual(response.body, { value: { error: "Unsupported ChatGPT control." } });
			assert.deepEqual(await readState(), afterCancel);
		}

		const browserRefused = await call(
			base,
			"GET",
			"/api/subscriptions/browser?id=00000000-0000-0000-0000-000000000000",
		);
		assertJsonResponse(browserRefused, 403);
		assert.deepEqual(browserRefused.body, { error: "Open sign-in from LearnHarness." });
		assert.deepEqual(await readState(), afterCancel);

		for (const pathname of [
			"/api/subscriptions/browser?id=00000000-0000-0000-0000-000000000000",
			"/api/subscriptions/browser?id=bad",
			"/api/subscriptions/browser",
		]) {
			const expired = await call(base, "GET", pathname, {
				headers: { "sec-fetch-site": "same-origin" },
			});
			assertJsonResponse(expired, 410);
			assert.deepEqual(expired.body, { error: "This sign-in action is no longer available." });
			assert.deepEqual(await readState(), afterCancel);
		}
	});
});

test("POST/PATCH/DELETE /api/custom-provider enforce same-origin, ETag, and validation", { skip }, async () => {
	await withCaseServer("custom-provider", {}, async (server) => {
		const base = server.url;
		const origin = { origin: base };

		const initial = await call(base, "GET", "/api/custom-provider");
		assertJsonResponse(initial);
		assert.equal(initial.headers.get("cache-control"), "no-store");
		const etag = assertEtag(initial);
		assertKeys(initial.body, CUSTOM_PROVIDER_KEYS);
		assert.equal(initial.body.baseUrl, "");
		assert.equal(initial.body.authMode, "keyless");
		assert.deepEqual(initial.body.models, []);
		assert.deepEqual(initial.body.overrides, {});
		assert.deepEqual(initial.body.manualModels, []);
		assert.equal(initial.body.keyPresent, false);
		assert.equal(initial.body.keySource, "none");
		assert.equal(initial.body.keyReuseRequired, false);

		const assertUnchanged = async () => {
			const current = await call(base, "GET", "/api/custom-provider");
			assertJsonResponse(current);
			assert.equal(assertEtag(current), etag);
			assert.deepEqual(current.body, initial.body);
		};

		const validBody = { baseUrl: "http://127.0.0.1:9/v1", authMode: "keyless" };

		const untrusted = await call(base, "POST", "/api/custom-provider", { body: validBody });
		assertJsonResponse(untrusted, 403);
		assert.deepEqual(untrusted.body, {
			error: "Custom configuration requires a trusted same-origin request.",
		});
		await assertUnchanged();

		for (const ifMatch of [undefined, '"wrong"']) {
			const stale = await call(base, "POST", "/api/custom-provider", {
				body: validBody,
				headers: { ...origin, ...(ifMatch ? { "if-match": ifMatch } : {}) },
			});
			assertJsonResponse(stale, 409);
			assert.deepEqual(stale.body, {
				error: "Custom configuration or credentials changed. Reload configuration and retry.",
			});
			await assertUnchanged();
		}

		const nonJson = await call(base, "POST", "/api/custom-provider", {
			body: JSON.stringify(validBody),
			raw: true,
			headers: { ...origin, "if-match": etag, "content-type": "text/plain" },
		});
		assertJsonResponse(nonJson, 415);
		assert.deepEqual(nonJson.body, { error: "JSON content-type is required." });
		await assertUnchanged();

		const malformed = await call(base, "POST", "/api/custom-provider", {
			body: "{bad",
			raw: true,
			headers: { ...origin, "if-match": etag, "content-type": "application/json" },
		});
		assertJsonResponse(malformed, 400);
		assert.deepEqual(malformed.body, { error: "Invalid JSON body." });
		await assertUnchanged();

		const nonObject = await call(base, "POST", "/api/custom-provider", {
			body: "[]",
			raw: true,
			headers: { ...origin, "if-match": etag, "content-type": "application/json" },
		});
		assertJsonResponse(nonObject, 400);
		assert.deepEqual(nonObject.body, { error: "Invalid JSON body" });
		await assertUnchanged();

		const validationCases = [
			[{ baseUrl: "not a url", authMode: "keyless" }, "Base URL must be http(s), with no credentials, query or fragment."],
			[{ baseUrl: "http://127.0.0.1:9/v1", authMode: "bogus" }, "Choose Keyless or API key authentication."],
			[
				{ baseUrl: "http://127.0.0.1:9/v1", authMode: "apiKey" },
				"Enter a new key or explicitly allow reuse of the effective existing key for this URL.",
			],
			[{ baseUrl: "http://127.0.0.1:9/v1", authMode: "apiKey", key: 5 }, "API key must be a string."],
			[{ baseUrl: "http://127.0.0.1:9/v1", authMode: "apiKey", key: "" }, "Choose Keyless to clear authentication."],
		];
		for (const [body, error] of validationCases) {
			const response = await call(base, "POST", "/api/custom-provider", {
				body,
				headers: { ...origin, "if-match": etag },
			});
			assertJsonResponse(response, 400);
			assert.deepEqual(response.body, { error });
			await assertUnchanged();
		}

		const badOverrides = await call(base, "PATCH", "/api/custom-provider", {
			body: { overrides: "bad" },
			headers: { ...origin, "if-match": etag },
		});
		assertJsonResponse(badOverrides, 400);
		assert.deepEqual(badOverrides.body, {
			error: "overrides must be a { modelId: { context?, maxTokens?, reasoning? } } map",
		});
		await assertUnchanged();

		const noEndpoint = await call(base, "PATCH", "/api/custom-provider", {
			body: { overrides: {} },
			headers: { ...origin, "if-match": etag },
		});
		assertJsonResponse(noEndpoint, 409);
		assert.deepEqual(noEndpoint.body, { error: "No custom endpoint configured" });
		await assertUnchanged();

		const deleteNonJson = await call(base, "DELETE", "/api/custom-provider", {
			headers: { ...origin, "if-match": etag },
		});
		assertJsonResponse(deleteNonJson, 415);
		assert.deepEqual(deleteNonJson.body, { error: "JSON content-type is required." });
		await assertUnchanged();

		const deletedEmpty = await call(base, "DELETE", "/api/custom-provider", {
			headers: { ...origin, "if-match": etag, "content-type": "application/json" },
		});
		assertJsonResponse(deletedEmpty);
		assert.equal(deletedEmpty.headers.get("cache-control"), "no-store");
		assert.deepEqual(deletedEmpty.body, { ok: true });
		const etagAfterEmpty = assertEtag(deletedEmpty);
		assert.notEqual(etagAfterEmpty, etag);

		const afterEmpty = await call(base, "GET", "/api/custom-provider");
		assertJsonResponse(afterEmpty);
		assert.equal(assertEtag(afterEmpty), etagAfterEmpty);
		assert.equal(afterEmpty.body.baseUrl, "");

		const deletedObject = await call(base, "DELETE", "/api/custom-provider", {
			body: {},
			headers: { ...origin, "if-match": etagAfterEmpty },
		});
		assertJsonResponse(deletedObject);
		assert.deepEqual(deletedObject.body, { ok: true });
		const etagAfterObject = assertEtag(deletedObject);
		assert.notEqual(etagAfterObject, etagAfterEmpty);

		const afterObject = await call(base, "GET", "/api/custom-provider");
		assertJsonResponse(afterObject);
		assert.equal(assertEtag(afterObject), etagAfterObject);
		assert.equal(afterObject.body.baseUrl, "");

		const discovery = await call(base, "POST", "/api/custom-provider", {
			body: validBody,
			headers: { ...origin, "if-match": etagAfterObject },
		});
		assertJsonResponse(discovery, 502);
		assert.deepEqual(discovery.body, {
			error: "Discovery request failed. If this endpoint has no /models list, add model IDs manually.",
		});
		const afterDiscovery = await call(base, "GET", "/api/custom-provider");
		assertJsonResponse(afterDiscovery);
		assert.equal(assertEtag(afterDiscovery), etagAfterObject);
		assert.equal(afterDiscovery.body.baseUrl, "");
	});
});

test("PATCH and DELETE /api/custom-provider update a configured endpoint", { skip }, async () => {
	await withCaseServer(
		"custom-provider-configured",
		{
			mutate(instance) {
				const file = path.join(instance.dataDir, "settings.json");
				const settings = JSON.parse(fs.readFileSync(file, "utf8"));
				settings.customProvider = {
					baseUrl: "http://127.0.0.1:9/v1",
					authMode: "keyless",
					credentialBindingId: "abc",
					models: [{ id: "fake-model" }],
					overrides: {},
				};
				fs.writeFileSync(file, JSON.stringify(settings, null, 2));
			},
		},
		async (server) => {
			const base = server.url;
			const origin = { origin: base };

			const initial = await call(base, "GET", "/api/custom-provider");
			assertJsonResponse(initial);
			const etag = assertEtag(initial);
			assert.equal(initial.body.baseUrl, "http://127.0.0.1:9/v1");
			assert.equal(initial.body.authMode, "keyless");
			assert.deepEqual(initial.body.models, [{ id: "fake-model" }]);
			assert.deepEqual(initial.body.overrides, {});
			assert.equal(initial.body.keyPresent, false);

			const patched = await call(base, "PATCH", "/api/custom-provider", {
				body: { overrides: { "fake-model": { context: 8192 } } },
				headers: { ...origin, "if-match": etag },
			});
			assertJsonResponse(patched);
			assert.equal(patched.headers.get("cache-control"), "no-store");
			assert.deepEqual(patched.body, { ok: true, overrides: { "fake-model": { context: 8192 } } });
			const etagAfterPatch = assertEtag(patched);
			assert.notEqual(etagAfterPatch, etag);

			const fetched = await call(base, "GET", "/api/custom-provider");
			assertJsonResponse(fetched);
			assert.equal(assertEtag(fetched), etagAfterPatch);
			assert.deepEqual(fetched.body.overrides, { "fake-model": { context: 8192 } });

			const deleted = await call(base, "DELETE", "/api/custom-provider", {
				body: {},
				headers: { ...origin, "if-match": etagAfterPatch },
			});
			assertJsonResponse(deleted);
			assert.deepEqual(deleted.body, { ok: true });
			const etagAfterDelete = assertEtag(deleted);
			assert.notEqual(etagAfterDelete, etagAfterPatch);

			const cleared = await call(base, "GET", "/api/custom-provider");
			assertJsonResponse(cleared);
			assert.equal(assertEtag(cleared), etagAfterDelete);
			assert.equal(cleared.body.baseUrl, "");
			assert.deepEqual(cleared.body.models, []);
			assert.deepEqual(cleared.body.overrides, {});
		},
	);
});

test("desktop mode requires the trusted-window header for custom-provider writes", { skip }, async () => {
	await withCaseServer("custom-provider-desktop", { desktop: true }, async (server) => {
		const base = server.url;
		const desktop = { "x-learnharness-desktop": server.desktopSecret };

		const refused = await call(base, "GET", "/api/custom-provider");
		assertJsonResponse(refused, 403);
		assert.deepEqual(refused.body, {
			error: "Desktop API access requires the trusted LearnHarness window.",
		});

		const initial = await call(base, "GET", "/api/custom-provider", { headers: desktop });
		assertJsonResponse(initial);
		const etag = assertEtag(initial);

		const untrustedWrite = await call(base, "POST", "/api/custom-provider", {
			body: { baseUrl: "http://127.0.0.1:9/v1", authMode: "keyless" },
			headers: { "if-match": etag },
		});
		assertJsonResponse(untrustedWrite, 403);
		assert.deepEqual(untrustedWrite.body, {
			error: "Desktop API access requires the trusted LearnHarness window.",
		});
		const afterUntrusted = await call(base, "GET", "/api/custom-provider", { headers: desktop });
		assertJsonResponse(afterUntrusted);
		assert.equal(assertEtag(afterUntrusted), etag);
		assert.deepEqual(afterUntrusted.body, initial.body);

		const discovery = await call(base, "POST", "/api/custom-provider", {
			body: { baseUrl: "http://127.0.0.1:9/v1", authMode: "keyless" },
			headers: { ...desktop, "if-match": etag },
		});
		assertJsonResponse(discovery, 502);
		assert.deepEqual(discovery.body, {
			error: "Discovery request failed. If this endpoint has no /models list, add model IDs manually.",
		});
		const afterDiscovery = await call(base, "GET", "/api/custom-provider", { headers: desktop });
		assertJsonResponse(afterDiscovery);
		assert.equal(assertEtag(afterDiscovery), etag);
		assert.deepEqual(afterDiscovery.body, initial.body);

		const deleted = await call(base, "DELETE", "/api/custom-provider", {
			body: {},
			headers: { ...desktop, "if-match": etag },
		});
		assertJsonResponse(deleted);
		assert.deepEqual(deleted.body, { ok: true });

		const cleared = await call(base, "GET", "/api/custom-provider", { headers: desktop });
		assertJsonResponse(cleared);
		assert.equal(cleared.body.baseUrl, "");
	});
});
