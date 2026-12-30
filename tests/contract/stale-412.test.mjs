import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { waitForTurnSettled } from "./lib/chat.mjs";
import { ROOT, withCaseServer } from "./lib/env.mjs";
import { configureFakeProvider, createGate, startFakeAiServer } from "./lib/fake-ai.mjs";
import { call, getJson, request } from "./lib/http.mjs";
import { assertJsonResponse } from "./lib/normalize.mjs";

const SPAWNED = process.env.CONTRACT_SPAWNED === "1";
const skip = !SPAWNED;
const pluginSkip = skip || (process.env.CONTRACT_SERVER_KIND === "blood" ? "plugin session kinds are dropped on the Blood server" : false);

const GOLDEN_TEACH = "chat_mv27rrra_feff23b6";
const PLUGIN_ID = "kinds-fixture";
const PLUGIN_KIND = `${PLUGIN_ID}:lesson`;

function removeCompactionMarker(instance) {
	const file = path.join(instance.dataDir, "chats", `${GOLDEN_TEACH}.json`);
	const record = JSON.parse(fs.readFileSync(file, "utf8"));
	record.messages = record.messages.filter(
		(message) => !(message.role === "custom" && message.customType === "compaction"),
	);
	fs.writeFileSync(file, JSON.stringify(record));
}

function installKindsFixture(instance) {
	const pluginsDir = path.join(instance.dataDir, "plugins");
	fs.mkdirSync(pluginsDir, { recursive: true });
	fs.cpSync(
		path.join(ROOT, "tests", "fixtures", "session-kinds-plugin"),
		path.join(pluginsDir, PLUGIN_ID, "dist"),
		{ recursive: true },
	);
	fs.writeFileSync(
		path.join(instance.dataDir, "plugins-state.json"),
		JSON.stringify({ version: 1, enabled: { [PLUGIN_ID]: true }, communityEnabled: true }),
	);
}

async function waitForPluginActive(base, id, timeoutMs = 15_000) {
	const deadline = Date.now() + timeoutMs;
	for (;;) {
		const catalog = await getJson(base, "/api/plugins");
		const plugin = catalog.plugins.find((entry) => entry.id === id);
		if (plugin?.status === "active" && plugin.enabled === true) return plugin;
		if (Date.now() > deadline) {
			throw new Error(`plugin ${id} did not become active within ${timeoutMs}ms`);
		}
		await new Promise((resolve) => setTimeout(resolve, 25));
	}
}

test("POST /api/chat returns 412 when the selected model changes during the compaction gate", { skip }, async () => {
	const fake = await startFakeAiServer({ modelIds: ["fake-tutor-1", "fake-tutor-2"] });
	try {
		await withCaseServer("stale-chat-412", { mutate: removeCompactionMarker }, async (server) => {
			const base = server.url;
			await configureFakeProvider(base, fake);

			const first = await call(base, "PUT", `/api/chats/${GOLDEN_TEACH}/settings`, {
				body: { model: { provider: "custom", id: "fake-tutor-1" } },
			});
			assertJsonResponse(first);
			assert.deepEqual(first.body.settings.model, { provider: "custom", id: "fake-tutor-1" });

			const gate = createGate();
			fake.enqueue({ gate, gateAfter: 0, chunks: ["Compaction summary."] });

			const pending = request(`${base}/api/chat`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					chatId: GOLDEN_TEACH,
					input: { type: "text", text: "Stale submission must not persist" },
				}),
				timeoutMs: 20_000,
			});

			const compactionRequest = await fake.waitForChatRequest(0);
			assert.equal(compactionRequest.body.stream, true);
			assert.equal(fake.state.chatRequests, 1);

			const second = await call(base, "PUT", `/api/chats/${GOLDEN_TEACH}/settings`, {
				body: { model: { provider: "custom", id: "fake-tutor-2" } },
			});
			assertJsonResponse(second);
			assert.deepEqual(second.body.settings.model, { provider: "custom", id: "fake-tutor-2" });

			gate.release();
			const response = await pending;
			assertJsonResponse(response, 412);
			assert.deepEqual(response.body, {
				code: "submission-stale",
				error: "The submission target or selected model changed. Your input has been kept.",
			});

			assert.equal(fake.state.chatRequests, 1);
			const detail = await getJson(base, `/api/chats/${GOLDEN_TEACH}`);
			assert.equal(detail.turnInFlight, false);
			assert.equal(
				detail.messages.some((message) => message.content === "Stale submission must not persist"),
				false,
			);
			assert.deepEqual(detail.settings.model, { provider: "custom", id: "fake-tutor-2" });
			const markers = detail.messages.filter(
				(message) => message.role === "custom" && message.customType === "compaction",
			);
			assert.equal(markers.length, 1);
			assert.equal(markers[0].details.model, "custom:fake-tutor-1");
			assert.equal(markers[0].content.includes("Compaction summary."), true);
		});
	} finally {
		await fake.close();
	}
});

test("POST /api/chats/:id/steer returns 412 when the live session binding is lost mid-turn", { skip: pluginSkip }, async () => {
	const fake = await startFakeAiServer();
	try {
		await withCaseServer("stale-steer-412", { mutate: installKindsFixture }, async (server) => {
			const base = server.url;
			await configureFakeProvider(base, fake);
			await waitForPluginActive(base, PLUGIN_ID);

			const created = await call(base, "POST", "/api/chats", {
				body: { title: "Steer stale", kind: PLUGIN_KIND },
			});
			assertJsonResponse(created);
			const chatId = created.body.id;

			const settings = await call(base, "PUT", `/api/chats/${chatId}/settings`, {
				body: { model: { provider: "custom", id: "fake-tutor-1" } },
			});
			assertJsonResponse(settings);

			const gate = createGate();
			fake.enqueue({ gate, gateAfter: 0, chunks: ["Hello"] });

			const sent = await call(base, "POST", "/api/chat", {
				body: { chatId, input: { type: "text", text: "Start a turn" } },
			});
			assertJsonResponse(sent);
			assert.deepEqual(sent.body, { ok: true });

			await fake.waitForChatRequest(0);

			const disabled = await call(base, "PUT", `/api/plugins/${PLUGIN_ID}`, { body: { enabled: false } });
			assertJsonResponse(disabled);
			const plugin = disabled.body.plugins.find((entry) => entry.id === PLUGIN_ID);
			assert.equal(plugin.enabled, false);

			const steer = await call(base, "POST", `/api/chats/${chatId}/steer`, {
				body: { input: { type: "steer", id: "steer_contract_1", text: "Steer text" } },
			});
			assertJsonResponse(steer, 412);
			assert.deepEqual(steer.body, {
				code: "submission-stale",
				error: "The live submission target changed. Your input has been kept.",
			});

			gate.release();
			await waitForTurnSettled(base, chatId);
			const detail = await getJson(base, `/api/chats/${chatId}`);
			assert.equal(detail.turnInFlight, false);
			assert.equal(
				detail.messages.some((message) => message.content === "Steer text"),
				false,
			);
		});
	} finally {
		await fake.close();
	}
});

test("POST /api/chat compacts an over-threshold chat before its turn", { skip }, async () => {
	const fake = await startFakeAiServer({ modelIds: ["fake-tutor-1"] });
	try {
		await withCaseServer("chat-compaction-gate", { mutate: removeCompactionMarker }, async (server) => {
			const base = server.url;
			await configureFakeProvider(base, fake);
			assertJsonResponse(await call(base, "PUT", `/api/chats/${GOLDEN_TEACH}/settings`, {
				body: { model: { provider: "custom", id: "fake-tutor-1" } },
			}));
			fake.enqueue({ chunks: ["Compaction summary."] });
			fake.enqueue({ chunks: ["After compaction."] });
			const sent = await call(base, "POST", "/api/chat", {
				body: { chatId: GOLDEN_TEACH, input: { type: "text", text: "Go on" } },
			});
			assertJsonResponse(sent);
			await waitForTurnSettled(base, GOLDEN_TEACH);
			const detail = await getJson(base, `/api/chats/${GOLDEN_TEACH}`);
			const marker = detail.messages.find((message) => message.customType === "compaction");
			assert.ok(marker?.content.endsWith("\n\nCompaction summary."));
			assert.equal(detail.compacting, false);
		});
	} finally {
		await fake.close();
	}
});
