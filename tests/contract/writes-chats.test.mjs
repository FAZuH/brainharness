import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { withCaseServer } from "./lib/env.mjs";
import { call, getJson } from "./lib/http.mjs";
import { assertJsonResponse, assertKeys } from "./lib/normalize.mjs";

const SPAWNED = process.env.CONTRACT_SPAWNED === "1";
const skip = !SPAWNED;

const GOLDEN_TEACH = "chat_mv27rrra_feff23b6";
const GOLDEN_STEER = "steer_job_mv28454n_25dc3185";

test("POST /api/chats creates, renames, and validates chats", { skip }, async () => {
	await withCaseServer("chats-create", {}, async (server) => {
		const base = server.url;

		const untitled = await call(base, "POST", "/api/chats", { body: {} });
		assertJsonResponse(untitled);
		assertKeys(untitled.body, ["id", "title"]);
		assert.match(untitled.body.id, /^chat_/);
		assert.equal(untitled.body.title, "Untitled session");

		const fetched = await call(base, "GET", `/api/chats/${untitled.body.id}`);
		assertJsonResponse(fetched);
		assert.equal(fetched.body.title, "Untitled session");
		assert.deepEqual(fetched.body.messages, []);
		assert.equal(fetched.body.hasRecord, true);

		const titled = await call(base, "POST", "/api/chats", { body: { title: "  My New Chat  " } });
		assertJsonResponse(titled);
		assert.equal(titled.body.title, "My New Chat");

		const practice = await call(base, "POST", "/api/chats", { body: { title: "Practice", kind: "practice" } });
		assertJsonResponse(practice);
		assert.equal(practice.body.title, "Practice");
		const practiceFetched = await call(base, "GET", `/api/chats/${practice.body.id}`);
		assertJsonResponse(practiceFetched);
		assert.equal(practiceFetched.body.kind, "practice");

		const listBeforeInvalid = await getJson(base, "/api/chats");

		const unknownKind = await call(base, "POST", "/api/chats", { body: { kind: "bogus" } });
		assertJsonResponse(unknownKind, 400);
		assert.deepEqual(unknownKind.body, {
			error: "Unknown or unavailable session kind",
			code: "session-kind-unavailable",
		});

		const nullBody = await call(base, "POST", "/api/chats", {
			body: "null",
			raw: true,
			headers: { "content-type": "application/json" },
		});
		assertJsonResponse(nullBody, 400);
		assert.deepEqual(nullBody.body, { error: "Invalid JSON body" });

		assert.deepEqual(await getJson(base, "/api/chats"), listBeforeInvalid);

		const renamed = await call(base, "PUT", `/api/chats/${titled.body.id}`, { body: { title: "  Renamed  " } });
		assertJsonResponse(renamed);
		assert.deepEqual(renamed.body, { title: "Renamed" });
		const renamedFetched = await call(base, "GET", `/api/chats/${titled.body.id}`);
		assertJsonResponse(renamedFetched);
		assert.equal(renamedFetched.body.title, "Renamed");

		for (const body of [{ title: "   " }, { title: 5 }]) {
			const invalid = await call(base, "PUT", `/api/chats/${titled.body.id}`, { body });
			assertJsonResponse(invalid, 400);
			assert.deepEqual(invalid.body, { error: "title must be a non-empty string" });
		}
		const malformed = await call(base, "PUT", `/api/chats/${titled.body.id}`, {
			body: "{bad",
			raw: true,
			headers: { "content-type": "application/json" },
		});
		assertJsonResponse(malformed, 400);
		assert.deepEqual(malformed.body, { error: "title must be a non-empty string" });

		const stillRenamed = await getJson(base, `/api/chats/${titled.body.id}`);
		assert.equal(stillRenamed.title, "Renamed");

		const listBeforeMissing = await getJson(base, "/api/chats");
		const missing = await call(base, "PUT", "/api/chats/nope", { body: { title: "x" } });
		assertJsonResponse(missing, 404);
		assert.deepEqual(missing.body, { error: "Not found" });
		assert.deepEqual(await getJson(base, "/api/chats"), listBeforeMissing);

		const list = await call(base, "GET", "/api/chats");
		assertJsonResponse(list);
		const ids = list.body.chats.map((chat) => chat.id);
		assert.ok(ids.includes(untitled.body.id));
		assert.ok(ids.includes(titled.body.id));
		assert.ok(ids.includes(practice.body.id));
	});
});

test("PUT /api/chats/:id/settings replaces chat settings and validates the catalog", { skip }, async () => {
	await withCaseServer("chats-settings", {}, async (server) => {
		const base = server.url;
		const created = await call(base, "POST", "/api/chats", { body: { title: "Settings Chat" } });
		assertJsonResponse(created);
		const id = created.body.id;

		const cleared = await call(base, "PUT", `/api/chats/${id}/settings`, { body: {} });
		assertJsonResponse(cleared);
		assert.deepEqual(cleared.body, { settings: {} });
		const clearedFetched = await call(base, "GET", `/api/chats/${id}`);
		assertJsonResponse(clearedFetched);
		assert.deepEqual(clearedFetched.body.settings, {});

		const model = { provider: "openrouter", id: "deepseek/deepseek-v4.1-flash" };
		const saved = await call(base, "PUT", `/api/chats/${id}/settings`, {
			body: { model, thinkingLevel: "high" },
		});
		assertJsonResponse(saved);
		assert.deepEqual(saved.body, { settings: { model, thinkingLevel: "high" } });
		const fetched = await call(base, "GET", `/api/chats/${id}`);
		assertJsonResponse(fetched);
		assert.deepEqual(fetched.body.settings, { model, thinkingLevel: "high" });
		assert.equal(fetched.body.modelDisplay.thinkingLevel, "high");

		const unknownProvider = await call(base, "PUT", `/api/chats/${id}/settings`, {
			body: { model: { provider: "nope", id: "nope" } },
		});
		assertJsonResponse(unknownProvider, 400);
		assert.match(unknownProvider.body.error, /^Unknown provider "nope"/);
		assert.deepEqual((await getJson(base, `/api/chats/${id}`)).settings, {
			model,
			thinkingLevel: "high",
		});

		const clamped = await call(base, "PUT", `/api/chats/${id}/settings`, {
			body: { model, thinkingLevel: "bogus" },
		});
		assertJsonResponse(clamped);
		assert.deepEqual(clamped.body, { settings: { model, thinkingLevel: "off" } });

		const malformed = await call(base, "PUT", `/api/chats/${id}/settings`, {
			body: "{bad",
			raw: true,
			headers: { "content-type": "application/json" },
		});
		assertJsonResponse(malformed, 400);
		assert.deepEqual(malformed.body, { error: "Invalid JSON body" });
		assert.deepEqual((await getJson(base, `/api/chats/${id}`)).settings, {
			model,
			thinkingLevel: "off",
		});

		const missing = await call(base, "PUT", "/api/chats/nope/settings", { body: {} });
		assertJsonResponse(missing, 404);
		assert.deepEqual(missing.body, { error: "Not found" });
		const stillMissing = await call(base, "GET", "/api/chats/nope");
		assertJsonResponse(stillMissing, 404);
	});
});

test("POST /api/chats/:id/artifact-ui persists the invert switch on a demo steer", { skip }, async () => {
	await withCaseServer("chats-artifact-ui", {}, async (server) => {
		const base = server.url;

		const inverted = await call(base, "POST", `/api/chats/${GOLDEN_TEACH}/artifact-ui`, {
			body: { input: { messageId: GOLDEN_STEER, inverted: true } },
		});
		assertJsonResponse(inverted);
		assert.deepEqual(inverted.body, { ok: true });
		const fetched = await call(base, "GET", `/api/chats/${GOLDEN_TEACH}`);
		assertJsonResponse(fetched);
		const message = fetched.body.messages.find((entry) => entry.id === GOLDEN_STEER);
		assert.ok(message, "expected the golden steer message");
		assert.deepEqual(message.details.ui, { inverted: true });

		const restored = await call(base, "POST", `/api/chats/${GOLDEN_TEACH}/artifact-ui`, {
			body: { input: { messageId: GOLDEN_STEER, inverted: false } },
		});
		assertJsonResponse(restored);
		assert.deepEqual(restored.body, { ok: true });
		const fetchedAgain = await call(base, "GET", `/api/chats/${GOLDEN_TEACH}`);
		assertJsonResponse(fetchedAgain);
		const restoredMessage = fetchedAgain.body.messages.find((entry) => entry.id === GOLDEN_STEER);
		assert.deepEqual(restoredMessage.details.ui, { inverted: false });

		const unknownMessage = await call(base, "POST", `/api/chats/${GOLDEN_TEACH}/artifact-ui`, {
			body: { input: { messageId: "nope", inverted: true } },
		});
		assertJsonResponse(unknownMessage, 400);
		assert.deepEqual(unknownMessage.body, { error: "No demo/figure steer with that message id" });

		const badInput = await call(base, "POST", `/api/chats/${GOLDEN_TEACH}/artifact-ui`, {
			body: { input: { messageId: 5, inverted: true } },
		});
		assertJsonResponse(badInput, 400);
		assert.deepEqual(badInput.body, { error: "input must be { messageId: string, inverted: boolean }" });

		const afterRefusals = await getJson(base, `/api/chats/${GOLDEN_TEACH}`);
		const unchangedMessage = afterRefusals.messages.find((entry) => entry.id === GOLDEN_STEER);
		assert.deepEqual(unchangedMessage.details.ui, { inverted: false });

		const unknownChat = await call(base, "POST", "/api/chats/nope/artifact-ui", {
			body: { input: { messageId: "x", inverted: true } },
		});
		assertJsonResponse(unknownChat, 404);
		assert.deepEqual(unknownChat.body, { error: "Unknown chat" });
		const stillMissing = await call(base, "GET", "/api/chats/nope");
		assertJsonResponse(stillMissing, 404);
	});
});

test("POST /api/chats/:id/dismiss appends a dismissal result for a dangling question", { skip }, async () => {
	await withCaseServer(
		"chats-dismiss",
		{
			mutate(instance) {
				const record = {
					id: "chat_dismiss_test",
					title: "Dismiss test",
					createdAt: "2026-01-01T00:00:00.000Z",
					updatedAt: "2026-01-01T00:00:00.000Z",
					messages: [
						{
							id: "msg_a",
							role: "assistant",
							content: [
								{
									type: "toolCall",
									id: "call_q1",
									name: "ask_user_question",
									arguments: {
										question: "Pick one",
										options: [
											{ label: "A", value: "a" },
											{ label: "B", value: "b" },
										],
									},
								},
							],
							timestamp: 1,
						},
					],
					version: 2,
				};
				fs.writeFileSync(
					path.join(instance.dataDir, "chats", "chat_dismiss_test.json"),
					JSON.stringify(record, null, "\t"),
				);
			},
		},
		async (server) => {
			const base = server.url;

			const dismissed = await call(base, "POST", "/api/chats/chat_dismiss_test/dismiss", {
				body: { input: { type: "dismiss", toolCallId: "call_q1", answer: { kind: "ask", dismissed: true } } },
			});
			assertJsonResponse(dismissed);
			assert.deepEqual(dismissed.body, { ok: true });

			const fetched = await call(base, "GET", "/api/chats/chat_dismiss_test");
			assertJsonResponse(fetched);
			assert.equal(fetched.body.messages.length, 2);
			const result = fetched.body.messages[1];
			assert.equal(result.role, "toolResult");
			assert.equal(result.toolCallId, "call_q1");
			assert.equal(result.toolName, "ask_user_question");
			assert.equal(result.isError, false);
			assert.deepEqual(result.details, { kind: "ask", dismissed: true });

			const again = await call(base, "POST", "/api/chats/chat_dismiss_test/dismiss", {
				body: { input: { type: "dismiss", toolCallId: "call_q1", answer: { kind: "ask", dismissed: true } } },
			});
			assertJsonResponse(again, 400);
			assert.deepEqual(again.body, { error: "dismiss input targets no pending question call" });

			const badInput = await call(base, "POST", "/api/chats/chat_dismiss_test/dismiss", { body: { input: {} } });
			assertJsonResponse(badInput, 400);
			assert.deepEqual(badInput.body, { error: "unknown input type: undefined" });

			const unknownType = await call(base, "POST", "/api/chats/chat_dismiss_test/dismiss", {
				body: { input: { type: "dismiss-question", toolCallId: "x" } },
			});
			assertJsonResponse(unknownType, 400);
			assert.deepEqual(unknownType.body, { error: "unknown input type: dismiss-question" });

			const afterRefusals = await getJson(base, "/api/chats/chat_dismiss_test");
			assert.deepEqual(afterRefusals.messages, fetched.body.messages);

			const unknownChat = await call(base, "POST", "/api/chats/nope/dismiss", { body: { input: {} } });
			assertJsonResponse(unknownChat, 404);
			assert.deepEqual(unknownChat.body, { error: "Unknown chat" });
			const stillMissing = await call(base, "GET", "/api/chats/nope");
			assertJsonResponse(stillMissing, 404);
		},
	);
});

test("POST /api/chats/:id/steer validates input and refuses without a live turn", { skip }, async () => {
	await withCaseServer("chats-steer", {}, async (server) => {
		const base = server.url;
		const created = await call(base, "POST", "/api/chats", { body: { title: "Steer Chat" } });
		assertJsonResponse(created);
		const id = created.body.id;

		for (const body of [{ input: { text: "hi" } }, { input: {} }]) {
			const invalid = await call(base, "POST", `/api/chats/${id}/steer`, { body });
			assertJsonResponse(invalid, 400);
			assert.deepEqual(invalid.body, { error: "unknown input type: undefined" });
		}

		const malformed = await call(base, "POST", `/api/chats/${id}/steer`, {
			body: "{bad",
			raw: true,
			headers: { "content-type": "application/json" },
		});
		assertJsonResponse(malformed, 400);
		assert.deepEqual(malformed.body, { error: "Invalid JSON body" });
		assert.deepEqual((await getJson(base, `/api/chats/${id}`)).messages, []);

		const unknownChat = await call(base, "POST", "/api/chats/nope/steer", { body: { input: { text: "hi" } } });
		assertJsonResponse(unknownChat, 404);
		assert.deepEqual(unknownChat.body, { error: "unknown chat" });
		const stillMissing = await call(base, "GET", "/api/chats/nope");
		assertJsonResponse(stillMissing, 404);

		const goldenBefore = await getJson(base, `/api/chats/${GOLDEN_TEACH}`);
		const noLiveTurn = await call(base, "POST", `/api/chats/${GOLDEN_TEACH}/steer`, {
			body: { input: { type: "steer", id: "steer_x", text: "hi" } },
		});
		assertJsonResponse(noLiveTurn, 409);
		assert.deepEqual(noLiveTurn.body, { error: "no live turn to steer" });
		assert.deepEqual(await getJson(base, `/api/chats/${GOLDEN_TEACH}`), goldenBefore);
	});
});

test("DELETE /api/chats/:id requires a mode and removes the chat", { skip }, async () => {
	await withCaseServer("chats-delete", {}, async (server) => {
		const base = server.url;
		const first = await call(base, "POST", "/api/chats", { body: { title: "Delete preserve" } });
		assertJsonResponse(first);
		const firstId = first.body.id;

		const beforeRefusals = await getJson(base, `/api/chats/${firstId}`);
		for (const pathname of [`/api/chats/${firstId}`, `/api/chats/${firstId}?mode=bogus`]) {
			const refused = await call(base, "DELETE", pathname);
			assert.equal(refused.status, 400);
			assert.deepEqual(await getJson(base, `/api/chats/${firstId}`), beforeRefusals);
		}

		const missing = await call(base, "DELETE", "/api/chats/nope?mode=preserve");
		assertJsonResponse(missing, 404);
		assert.deepEqual(missing.body, { error: "No such session", code: "not_found" });
		const stillMissing = await call(base, "GET", "/api/chats/nope");
		assertJsonResponse(stillMissing, 404);

		const preserved = await call(base, "DELETE", `/api/chats/${firstId}?mode=preserve`);
		assertJsonResponse(preserved);
		assertKeys(preserved.body, ["ok", "mode", "stats", "jobsRemoved", "graphRevision", "report"]);
		assert.equal(preserved.body.ok, true);
		assert.equal(preserved.body.mode, "preserve");
		assertKeys(preserved.body.stats, ["nodesRemoved", "chainsRemoved", "coverageRemoved", "checkpointsRemoved"]);
		assert.deepEqual(preserved.body.stats, {
			nodesRemoved: 0,
			chainsRemoved: 0,
			coverageRemoved: 0,
			checkpointsRemoved: 0,
		});
		assert.equal(preserved.body.jobsRemoved, 0);
		assert.equal(typeof preserved.body.graphRevision, "number");
		assert.deepEqual(preserved.body.report, {
			graph: "completed",
			chats: [
				{
					chatId: firstId,
					coverage: { status: "completed", removedRows: 0, skipped: [] },
					purge: "not_requested",
					source: "deleted",
				},
			],
		});

		const gone = await call(base, "GET", `/api/chats/${firstId}`);
		assertJsonResponse(gone, 404);
		const again = await call(base, "DELETE", `/api/chats/${firstId}?mode=preserve`);
		assertJsonResponse(again, 404);
		assert.deepEqual(again.body, { error: "No such session", code: "not_found" });

		const second = await call(base, "POST", "/api/chats", { body: { title: "Delete purge" } });
		assertJsonResponse(second);
		const purged = await call(base, "DELETE", `/api/chats/${second.body.id}?mode=purge`);
		assertJsonResponse(purged);
		assert.equal(purged.body.ok, true);
		assert.equal(purged.body.mode, "purge");
		assert.equal(purged.body.report.chats[0].chatId, second.body.id);
		const purgedGone = await call(base, "GET", `/api/chats/${second.body.id}`);
		assertJsonResponse(purgedGone, 404);
	});
});
