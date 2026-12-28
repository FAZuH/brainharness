import assert from "node:assert/strict";
import { test } from "node:test";
import { withCaseServer } from "./lib/env.mjs";
import { call, getJson } from "./lib/http.mjs";
import { assertContentType, assertJsonResponse } from "./lib/normalize.mjs";

const SPAWNED = process.env.CONTRACT_SPAWNED === "1";
const skip = !SPAWNED;

const GOLDEN_TEACH = "chat_mv27rrra_feff23b6";

test("unknown API routes and wrong methods return 404 with an empty body", { skip }, async () => {
	await withCaseServer("errors-404", {}, async (server) => {
		const base = server.url;
		for (const [method, pathname, body] of [
			["GET", "/api/nope", undefined],
			["POST", "/api/boot", {}],
			["DELETE", "/api/boot", undefined],
		]) {
			const response = await call(base, method, pathname, { body });
			assert.equal(response.status, 404, `${method} ${pathname}`);
			assert.equal(response.text, "");
			assert.equal(response.headers.get("content-type"), null);
		}
	});
});

test("malformed JSON bodies return 400 JSON errors", { skip }, async () => {
	await withCaseServer("errors-400", {}, async (server) => {
		const base = server.url;
		const created = await call(base, "POST", "/api/chats", { body: { title: "Errors Chat" } });
		assertJsonResponse(created);
		const id = created.body.id;

		const before = {
			chat: await getJson(base, `/api/chats/${id}`),
			settings: await getJson(base, "/api/settings"),
			prompts: await getJson(base, "/api/settings/prompts"),
			graph: await getJson(base, "/api/graph"),
			render: await getJson(base, "/api/graph/render-settings"),
			sources: await getJson(base, "/api/graph/sources"),
			keys: await getJson(base, "/api/keys"),
			themes: await getJson(base, "/api/themes"),
		};

		const routes = [
			["PUT", `/api/chats/${id}/settings`],
			["PUT", "/api/settings/general"],
			["PUT", "/api/settings/prompts/shared/10-voice.md"],
			["PUT", "/api/graph/positions"],
			["PUT", "/api/graph/render-settings"],
			["POST", "/api/graph/sources"],
			["PUT", "/api/keys/OPENROUTER_API_KEY"],
			["POST", `/api/chats/${id}/steer`],
			["POST", "/api/themes"],
		];
		for (const [method, pathname] of routes) {
			const response = await call(base, method, pathname, {
				body: "{bad",
				raw: true,
				headers: { "content-type": "application/json" },
			});
			assertJsonResponse(response, 400);
			assert.equal(typeof response.body.error, "string", `${method} ${pathname}`);
			assert.ok(response.body.error.length > 0, `${method} ${pathname}`);
		}

		assert.deepEqual(await getJson(base, `/api/chats/${id}`), before.chat);
		assert.deepEqual(await getJson(base, "/api/settings"), before.settings);
		assert.deepEqual(await getJson(base, "/api/settings/prompts"), before.prompts);
		assert.deepEqual(await getJson(base, "/api/graph"), before.graph);
		assert.deepEqual(await getJson(base, "/api/graph/render-settings"), before.render);
		assert.deepEqual(await getJson(base, "/api/graph/sources"), before.sources);
		assert.deepEqual(await getJson(base, "/api/keys"), before.keys);
		assert.deepEqual(await getJson(base, "/api/themes"), before.themes);
	});
});

test("error matrix covers 400, 404, 405, 409, 413, 415, and 503", { skip }, async () => {
	await withCaseServer("errors-matrix", {}, async (server) => {
		const base = server.url;
		const chatsBefore = await getJson(base, "/api/chats");
		const goldenBefore = await getJson(base, `/api/chats/${GOLDEN_TEACH}`);
		const subsBefore = await getJson(base, "/api/subscriptions", {
			headers: { "x-learnharness-subscriptions": "1" },
		});
		const sttKeyBefore = await getJson(base, "/api/stt/custom-key");

		const badRequest = await call(base, "POST", "/api/chats", { body: { kind: "bogus" } });
		assertJsonResponse(badRequest, 400);
		assert.equal(badRequest.body.code, "session-kind-unavailable");

		const notFound = await call(base, "GET", "/api/chats/nope");
		assertJsonResponse(notFound, 404);
		assert.deepEqual(notFound.body, { error: "Not found" });

		const methodNotAllowed = await call(base, "GET", "/api/plugins/nope/documents/markdown");
		assert.equal(methodNotAllowed.status, 405);
		assert.equal(methodNotAllowed.text, "");
		assert.equal(methodNotAllowed.headers.get("content-type"), null);

		const conflict = await call(base, "POST", `/api/chats/${GOLDEN_TEACH}/steer`, {
			body: { input: { type: "steer", id: "steer_x", text: "hi" } },
		});
		assertJsonResponse(conflict, 409);
		assert.deepEqual(conflict.body, { error: "no live turn to steer" });

		const tooLarge = await call(base, "POST", "/api/subscriptions", {
			body: { providerId: "chatgpt", op: "login", extra: "x".repeat(17000) },
			headers: { "x-learnharness-subscriptions": "1", origin: base },
		});
		assertJsonResponse(tooLarge, 413);
		assert.deepEqual(tooLarge.body, { error: "Request too large." });

		const unsupportedMedia = await call(base, "PUT", "/api/stt/custom-key", {
			body: "x",
			raw: true,
			headers: { "content-type": "text/plain" },
		});
		assertJsonResponse(unsupportedMedia, 415);
		assert.deepEqual(unsupportedMedia.body, { message: "Expected JSON." });

		const unavailable = await call(base, "POST", "/api/chat", {
			body: { chatId: GOLDEN_TEACH, input: { type: "text", text: "hi" } },
		});
		assertJsonResponse(unavailable, 503);
		assert.deepEqual(unavailable.body, {
			error: "No OpenRouter key is set — add one in Settings → Providers",
			code: "provider_key_missing",
			provider: "openrouter",
			slots: ["strong"],
		});

		assert.deepEqual(await getJson(base, "/api/chats"), chatsBefore);
		assert.deepEqual(await getJson(base, `/api/chats/${GOLDEN_TEACH}`), goldenBefore);
		assert.deepEqual(
			await getJson(base, "/api/subscriptions", { headers: { "x-learnharness-subscriptions": "1" } }),
			subsBefore,
		);
		assert.deepEqual(await getJson(base, "/api/stt/custom-key"), sttKeyBefore);
	});
});
