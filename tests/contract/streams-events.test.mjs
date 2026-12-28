import assert from "node:assert/strict";
import { test } from "node:test";
import { waitForTurnSettled } from "./lib/chat.mjs";
import { withCaseServer } from "./lib/env.mjs";
import { configureFakeProvider, createGate, startFakeAiServer } from "./lib/fake-ai.mjs";
import { call, getJson } from "./lib/http.mjs";
import { assertJsonResponse } from "./lib/normalize.mjs";
import { assertSseHeaders, openSse, parseSseData } from "./lib/streams.mjs";

const SPAWNED = process.env.CONTRACT_SPAWNED === "1";
const skip = !SPAWNED;

function assistantText(message) {
	return message.content
		.filter((part) => part.type === "text")
		.map((part) => part.text)
		.join("");
}

async function openEventsAndWarm(base) {
	for (let attempt = 0; attempt < 5; attempt += 1) {
		const stream = openSse(base, "/api/events");
		const created = await call(base, "POST", "/api/chats", { body: { title: `events-warm-${attempt}` } });
		assertJsonResponse(created);
		try {
			const frames = await stream.collectUntil((frame) => frame.event === "chats-changed", 1500);
			return { stream, warmFrame: frames[frames.length - 1] };
		} catch {
			/* the request may have raced the subscription; retry on a fresh stream */
			await stream.close();
		}
	}
	throw new Error("expected the events stream to deliver a chats-changed frame");
}

test("GET /api/events streams notification frames and stays open", { skip }, async () => {
	await withCaseServer("events-stream", {}, async (server) => {
		const base = server.url;
		const { stream, warmFrame } = await openEventsAndWarm(base);
		try {
			const response = await stream.headers();
			assertSseHeaders(response);
			assert.equal(warmFrame.event, "chats-changed");
			assert.deepEqual(parseSseData(warmFrame), {});
			assert.equal(warmFrame.comment, null);

			const created = await call(base, "POST", "/api/chats", { body: { title: "Events Chat" } });
			assertJsonResponse(created);
			const chatId = created.body.id;
			const createdFrame = await stream.next();
			assert.equal(createdFrame.event, "chats-changed");
			assert.deepEqual(parseSseData(createdFrame), {});

			const renamed = await call(base, "PUT", `/api/chats/${chatId}`, { body: { title: "Renamed" } });
			assertJsonResponse(renamed);
			assert.equal((await getJson(base, `/api/chats/${chatId}`)).title, "Renamed");
			const renamedFrame = await stream.next();
			assert.equal(renamedFrame.event, "chats-changed");
			assert.deepEqual(parseSseData(renamedFrame), {});

			const deleted = await call(base, "DELETE", `/api/chats/${chatId}?mode=purge`);
			assertJsonResponse(deleted);
			const gone = await call(base, "GET", `/api/chats/${chatId}`);
			assertJsonResponse(gone, 404);
			const deletedFrame = await stream.next();
			assert.equal(deletedFrame.event, "chats-changed");
			assert.deepEqual(parseSseData(deletedFrame), {});

			// The channel never self-closes with a [DONE] sentinel.
			const after = await call(base, "POST", "/api/chats", { body: { title: "Still Open" } });
			assertJsonResponse(after);
			const afterFrame = await stream.next();
			assert.equal(afterFrame.event, "chats-changed");
			assert.notEqual(afterFrame.data, "[DONE]");
			assert.deepEqual(parseSseData(afterFrame), {});

			// A distinct event after the chats-changed sequence proves the
			// mutations above queued no extra or duplicate chats-changed frames.
			const sentinel = await call(base, "POST", "/api/graph/sources", {
				body: { action: "create-folder", name: "Events Sentinel", parentId: null },
			});
			assertJsonResponse(sentinel);
			const sentinelFrame = await stream.next();
			assert.equal(sentinelFrame.event, "sources-changed");
			assert.deepEqual(parseSseData(sentinelFrame), {});
		} finally {
			await stream.close();
		}
	});
});

test("cancelling one /api/events connection leaves the bus serving other windows", { skip }, async () => {
	await withCaseServer("events-cancel", {}, async (server) => {
		const base = server.url;
		const first = await openEventsAndWarm(base);
		let second;
		try {
			second = await openEventsAndWarm(base);
			await first.stream.close();

			const created = await call(base, "POST", "/api/chats", { body: { title: "After cancel" } });
			assertJsonResponse(created);
			const frame = await second.stream.next();
			assert.equal(frame.event, "chats-changed");
			assert.deepEqual(parseSseData(frame), {});

			const boot = await call(base, "GET", "/api/boot");
			assertJsonResponse(boot);
		} finally {
			await first.stream.close();
			await second?.stream.close();
		}
	});
});

test("GET /api/events emits turn-started and turn-settled with the chat id", { skip }, async () => {
	const fake = await startFakeAiServer();
	try {
		await withCaseServer("events-turn", {}, async (server) => {
			const base = server.url;
			await configureFakeProvider(base, fake);
			const { stream } = await openEventsAndWarm(base);
			try {
				const created = await call(base, "POST", "/api/chats", { body: { title: "Events Turn" } });
				assertJsonResponse(created);
				const chatId = created.body.id;
				const createdFrame = await stream.next();
				assert.equal(createdFrame.event, "chats-changed");

				const gate = createGate();
				fake.enqueue({ chunks: ["Hello ", "world"], gate, gateAfter: 1 });
				const sent = await call(base, "POST", "/api/chat", {
					body: { chatId, input: { type: "text", text: "hi" } },
				});
				assertJsonResponse(sent);
				assert.deepEqual(sent.body, { ok: true });
				await fake.waitForChatRequest(0);

				const startedFrames = await stream.collectUntil((frame) => frame.event === "turn-started", 5000);
				const started = startedFrames[startedFrames.length - 1];
				assert.equal(started.event, "turn-started");
				assert.deepEqual(parseSseData(started), { chatId });

				gate.release();
				const settledFrames = await stream.collectUntil((frame) => frame.event === "turn-settled", 5000);
				const settled = settledFrames[settledFrames.length - 1];
				assert.equal(settled.event, "turn-settled");
				assert.deepEqual(parseSseData(settled), { chatId });
				for (const frame of [...startedFrames, ...settledFrames]) {
					assert.notEqual(frame.data, "[DONE]");
				}
				const detail = await waitForTurnSettled(base, chatId);
				assert.equal(detail.turnInFlight, false);
				assert.deepEqual(
					detail.messages.map((message) => message.role),
					["user", "assistant"],
				);
				assert.equal(detail.messages[0].content, "hi");
				assert.equal(assistantText(detail.messages[1]), "Hello world");
				assert.equal(detail.messages[1].stopReason, "stop");
			} finally {
				await stream.close();
			}
		});
	} finally {
		await fake.close();
	}
});
