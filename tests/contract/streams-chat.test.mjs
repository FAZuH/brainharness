import assert from "node:assert/strict";
import { test } from "node:test";
import { waitForTurnSettled } from "./lib/chat.mjs";
import { withCaseServer } from "./lib/env.mjs";
import {
	FAKE_MODEL_ID,
	FAKE_REPLY_CHUNKS,
	FAKE_REPLY_TEXT,
	configureFakeProvider,
	createGate,
	startFakeAiServer,
	waitForAbort,
} from "./lib/fake-ai.mjs";
import { call, getJson } from "./lib/http.mjs";
import { assertJsonResponse } from "./lib/normalize.mjs";
import { assertSseHeaders, openSse, parseSseData } from "./lib/streams.mjs";

const SPAWNED = process.env.CONTRACT_SPAWNED === "1";
const skip = !SPAWNED;

const GOLDEN_TEACH = "chat_mv27rrra_feff23b6";

function frameType(frame) {
	return frame.data === "[DONE]" ? "[DONE]" : parseSseData(frame).type;
}

function frameTypes(frames) {
	return frames.map(frameType);
}

function assistantText(message) {
	return message.content
		.filter((part) => part.type === "text")
		.map((part) => part.text)
		.join("");
}

test("GET /api/chats/:id/stream returns 404 for unknown chats and turn-settled for idle chats", { skip }, async () => {
	await withCaseServer("chat-stream-idle", {}, async (server) => {
		const base = server.url;

		const unknown = await call(base, "GET", "/api/chats/nope/stream");
		assertJsonResponse(unknown, 404);
		assert.deepEqual(unknown.body, { error: "Unknown chat" });

		const created = await call(base, "POST", "/api/chats", { body: { title: "Idle Stream" } });
		assertJsonResponse(created);
		const chatId = created.body.id;

		for (const id of [chatId, GOLDEN_TEACH]) {
			const stream = openSse(base, `/api/chats/${id}/stream`);
			try {
				const response = await stream.headers();
				assertSseHeaders(response);
				const frames = await stream.collectAll();
				assert.deepEqual(frameTypes(frames), ["turn-settled", "[DONE]"]);
				assert.deepEqual(parseSseData(frames[0]), { type: "turn-settled" });
				assert.equal(frames[1].data, "[DONE]");
				for (const frame of frames) assert.equal(frame.event, null);
			} finally {
				await stream.close();
			}
		}

		const detail = await getJson(base, `/api/chats/${chatId}`);
		assert.deepEqual(detail.messages, []);
		assert.equal(detail.turnInFlight, false);
	});
});

test("POST /api/chat acknowledges and GET /api/chats/:id/stream streams a fake turn in order", { skip }, async () => {
	const fake = await startFakeAiServer();
	try {
		await withCaseServer("chat-stream-turn", {}, async (server) => {
			const base = server.url;
			await configureFakeProvider(base, fake);
			const created = await call(base, "POST", "/api/chats", { body: { title: "Stream Turn" } });
			assertJsonResponse(created);
			const chatId = created.body.id;

			const gate = createGate();
			fake.enqueue({ chunks: FAKE_REPLY_CHUNKS, gate, gateAfter: 1 });
			const sent = await call(base, "POST", "/api/chat", {
				body: { chatId, input: { type: "text", text: "Teach me" } },
			});
			assertJsonResponse(sent);
			assert.deepEqual(sent.body, { ok: true });

			const request = await fake.waitForChatRequest(0);
			assert.equal(fake.state.chatRequests, 1);
			assert.equal(request.body.stream, true);
			assert.ok(
				request.body.messages.some((message) => message.role === "user" && JSON.stringify(message.content).includes("Teach me")),
				"expected the fake provider to receive the user prompt",
			);

			const stream = openSse(base, `/api/chats/${chatId}/stream`);
			try {
				const response = await stream.headers();
				assertSseHeaders(response);
				const live = await stream.collectUntil((frame) => frameType(frame) === "message_update", 5000);
				assert.deepEqual(frameTypes(live), ["agent_start", "turn_start", "message_start", "message_update"]);
				const partial = parseSseData(live[3]).message;
				assert.equal(partial.role, "assistant");
				assert.equal(partial.provider, "custom");
				assert.equal(partial.model, FAKE_MODEL_ID);
				assert.equal(assistantText(partial), FAKE_REPLY_CHUNKS[0]);

				gate.release();
				const rest = await stream.collectAll(5000);
				const types = frameTypes(rest);
				assert.deepEqual(types.slice(-4), ["message_end", "turn_end", "agent_end", "[DONE]"]);
				assert.ok(types.slice(0, -4).every((type) => type === "message_update"));
				const updates = rest.filter((frame) => frameType(frame) === "message_update");
				assert.ok(updates.length >= 1);
				assert.equal(assistantText(parseSseData(updates[updates.length - 1]).message), FAKE_REPLY_TEXT);
				const messageEnd = parseSseData(rest[rest.length - 4]).message;
				assert.equal(assistantText(messageEnd), FAKE_REPLY_TEXT);
				assert.equal(messageEnd.stopReason, "stop");
				const agentEnd = parseSseData(rest[rest.length - 2]);
				assert.equal(assistantText(agentEnd.messages.at(-1)), FAKE_REPLY_TEXT);
				for (const frame of [...live, ...rest]) assert.equal(frame.event, null);
			} finally {
				await stream.close();
			}

			const detail = await waitForTurnSettled(base, chatId);
			assert.equal(detail.turnInFlight, false);
			assert.deepEqual(
				detail.messages.map((message) => message.role),
				["user", "assistant"],
			);
			assert.equal(detail.messages[0].content, "Teach me");
			assert.equal(assistantText(detail.messages[1]), FAKE_REPLY_TEXT);
			assert.equal(detail.messages[1].stopReason, "stop");
			assert.equal(fake.state.chatRequests, 1);
		});
	} finally {
		await fake.close();
	}
});

test("reattaching to a running turn replays the log then streams live frames to [DONE]", { skip }, async () => {
	const fake = await startFakeAiServer();
	try {
		await withCaseServer("chat-stream-reattach", {}, async (server) => {
			const base = server.url;
			await configureFakeProvider(base, fake);
			const created = await call(base, "POST", "/api/chats", { body: { title: "Reattach" } });
			assertJsonResponse(created);
			const chatId = created.body.id;

			const gate = createGate();
			fake.enqueue({ chunks: FAKE_REPLY_CHUNKS, gate, gateAfter: 1 });
			const sent = await call(base, "POST", "/api/chat", {
				body: { chatId, input: { type: "text", text: "Reconnect" } },
			});
			assertJsonResponse(sent);
			await fake.waitForChatRequest(0);

			const first = openSse(base, `/api/chats/${chatId}/stream`);
			try {
				const live = await first.collectUntil((frame) => frameType(frame) === "message_update", 5000);
				assert.deepEqual(frameTypes(live), ["agent_start", "turn_start", "message_start", "message_update"]);
				assert.equal(assistantText(parseSseData(live[3]).message), FAKE_REPLY_CHUNKS[0]);
			} finally {
				await first.close();
			}

			const second = openSse(base, `/api/chats/${chatId}/stream`);
			try {
				const replay = await second.collectUntil((frame) => frameType(frame) === "message_update", 5000);
				assert.deepEqual(frameTypes(replay), ["agent_start", "turn_start", "message_start", "message_update"]);
				assert.equal(assistantText(parseSseData(replay[3]).message), FAKE_REPLY_CHUNKS[0]);

				gate.release();
				const rest = await second.collectAll(5000);
				const types = frameTypes(rest);
				assert.deepEqual(types.slice(-4), ["message_end", "turn_end", "agent_end", "[DONE]"]);
				assert.ok(types.slice(0, -4).every((type) => type === "message_update"));
				assert.equal(assistantText(parseSseData(rest[rest.length - 4]).message), FAKE_REPLY_TEXT);
			} finally {
				await second.close();
			}

			const detail = await waitForTurnSettled(base, chatId);
			assert.equal(detail.messages.length, 2);
			assert.equal(assistantText(detail.messages[1]), FAKE_REPLY_TEXT);
			assert.equal(detail.messages[1].stopReason, "stop");
			assert.equal(fake.state.chatRequests, 1);
		});
	} finally {
		await fake.close();
	}
});

test("POST /api/activity/abort stops a running turn, closes streams cleanly, and persists the partial reply", { skip }, async () => {
	const fake = await startFakeAiServer();
	try {
		await withCaseServer("chat-stream-abort", {}, async (server) => {
			const base = server.url;
			await configureFakeProvider(base, fake);
			const created = await call(base, "POST", "/api/chats", { body: { title: "Abort" } });
			assertJsonResponse(created);
			const chatId = created.body.id;

			const gate = createGate();
			fake.enqueue({ chunks: ["Partial ", "rest"], gate, gateAfter: 1 });
			const sent = await call(base, "POST", "/api/chat", {
				body: { chatId, input: { type: "text", text: "Abort me" } },
			});
			assertJsonResponse(sent);
			const request = await fake.waitForChatRequest(0);

			const stream = openSse(base, `/api/chats/${chatId}/stream`);
			try {
				const live = await stream.collectUntil((frame) => frameType(frame) === "message_update", 5000);
				assert.equal(assistantText(parseSseData(live[live.length - 1]).message), "Partial ");

				const aborted = await call(base, "POST", "/api/activity/abort", {
					body: { kind: "turn", id: chatId },
				});
				assertJsonResponse(aborted);
				assert.deepEqual(aborted.body, { ok: true });
				await waitForAbort(request);
				assert.equal(request.abortedFlag, true);

				const rest = await stream.collectAll(5000);
				const types = frameTypes(rest);
				assert.deepEqual(types.slice(-4), ["message_end", "turn_end", "agent_end", "[DONE]"]);
				assert.ok(types.slice(0, -4).every((type) => type === "message_update"));
				const messageEnd = parseSseData(rest[rest.length - 4]).message;
				assert.equal(assistantText(messageEnd), "Partial ");
				assert.equal(messageEnd.stopReason, "aborted");
				for (const frame of rest) assert.ok(!frame.data.includes("rest"), "aborted turn must not emit later chunks");
			} finally {
				await stream.close();
			}

			const detail = await waitForTurnSettled(base, chatId);
			assert.equal(detail.turnInFlight, false);
			assert.equal(detail.messages.length, 2);
			assert.equal(assistantText(detail.messages[1]), "Partial ");
			assert.equal(detail.messages[1].stopReason, "aborted");

			const again = await call(base, "POST", "/api/activity/abort", {
				body: { kind: "turn", id: chatId },
			});
			assertJsonResponse(again, 409);
			assert.deepEqual(again.body, { ok: false, reason: "not_running" });

			const settled = openSse(base, `/api/chats/${chatId}/stream`);
			try {
				const frames = await settled.collectAll();
				assert.deepEqual(frameTypes(frames), ["turn-settled", "[DONE]"]);
			} finally {
				await settled.close();
			}
		});
	} finally {
		await fake.close();
	}
});

test("POST /api/chat validates input and rejects a second turn while one is running", { skip }, async () => {
	const fake = await startFakeAiServer();
	try {
		await withCaseServer("chat-stream-contention", {}, async (server) => {
			const base = server.url;
			await configureFakeProvider(base, fake);
			const created = await call(base, "POST", "/api/chats", { body: { title: "Contention" } });
			assertJsonResponse(created);
			const chatId = created.body.id;

			const badInput = await call(base, "POST", "/api/chat", {
				body: { chatId, input: { type: "text", text: "   " } },
			});
			assertJsonResponse(badInput, 400);
			assert.deepEqual(badInput.body, { error: "text input requires non-empty text or images" });

			const missingInput = await call(base, "POST", "/api/chat", { body: { chatId } });
			assertJsonResponse(missingInput, 400);
			assert.deepEqual(missingInput.body, { error: "input must be an object" });

			const unknownChat = await call(base, "POST", "/api/chat", {
				body: { chatId: "nope", input: { type: "text", text: "hi" } },
			});
			assertJsonResponse(unknownChat, 404);
			assert.deepEqual(unknownChat.body, { error: "Unknown chat" });
			assert.equal(fake.state.chatRequests, 0);

			const gate = createGate();
			fake.enqueue({ chunks: ["One ", "reply"], gate, gateAfter: 1 });
			const first = await call(base, "POST", "/api/chat", {
				body: { chatId, input: { type: "text", text: "one" } },
			});
			assertJsonResponse(first);
			assert.deepEqual(first.body, { ok: true });
			await fake.waitForChatRequest(0);

			const second = await call(base, "POST", "/api/chat", {
				body: { chatId, input: { type: "text", text: "two" } },
			});
			assertJsonResponse(second, 409);
			assert.deepEqual(second.body, { error: "A turn is already running for this session" });
			assert.equal(fake.state.chatRequests, 1);

			gate.release();
			const detail = await waitForTurnSettled(base, chatId);
			assert.deepEqual(
				detail.messages.map((message) => message.role),
				["user", "assistant"],
			);
			assert.equal(detail.messages[0].content, "one");
			assert.equal(assistantText(detail.messages[1]), "One reply");
			assert.equal(fake.state.chatRequests, 1);
		});
	} finally {
		await fake.close();
	}
});

test("a Claude model on the custom endpoint delivers prose through send_to_user", { skip }, async () => {
	const model = "claude-fake-1";
	const fake = await startFakeAiServer({ modelIds: [model] });
	try {
		await withCaseServer("chat-send-to-user", {}, async (server) => {
			const base = server.url;
			await configureFakeProvider(base, fake, { modelId: model });
			const created = await call(base, "POST", "/api/chats", { body: { title: "Send" } });
			const chatId = created.body.id;
			fake.enqueue({ toolCalls: [{ name: "send_to_user", arguments: { message: "Hello learner" } }] });
			fake.enqueue({ chunks: ["done"] });
			const sent = await call(base, "POST", "/api/chat", {
				body: { chatId, input: { type: "text", text: "Teach me" } },
			});
			assertJsonResponse(sent);
			await waitForTurnSettled(base, chatId);
			const detail = await getJson(base, `/api/chats/${chatId}`);
			const result = detail.messages.find((message) => message.toolName === "send_to_user");
			assert.equal(result?.isError, false);
			assert.equal(result?.details, "Message received for display.");
		});
	} finally {
		await fake.close();
	}
});
