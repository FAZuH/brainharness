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
import { assertNdjsonHeaders, openNdjson } from "./lib/streams.mjs";

const SPAWNED = process.env.CONTRACT_SPAWNED === "1";
const skip = !SPAWNED;

async function createChatWithReply(base, fake) {
	const created = await call(base, "POST", "/api/chats", { body: { title: "Side Chat" } });
	assertJsonResponse(created);
	const chatId = created.body.id;
	fake.enqueue({ chunks: FAKE_REPLY_CHUNKS });
	const sent = await call(base, "POST", "/api/chat", {
		body: { chatId, input: { type: "text", text: "Teach me" } },
	});
	assertJsonResponse(sent);
	const detail = await waitForTurnSettled(base, chatId);
	const assistant = detail.messages.find((message) => message.role === "assistant");
	assert.ok(assistant, "expected an assistant message to anchor the side question");
	const anchor = {
		messageId: assistant.id,
		partId: `${assistant.id}-t0`,
		blockIndex: 0,
		blockText: FAKE_REPLY_TEXT,
	};
	return { chatId, anchor };
}

function openAsk(base, chatId, body) {
	return openNdjson(base, `/api/chats/${chatId}/side-chats`, {
		method: "POST",
		headers: { "content-type": "application/json", origin: base },
		body: JSON.stringify(body),
	});
}

test("POST /api/chats/:id/side-chats streams NDJSON frames and persists the thread", { skip }, async () => {
	const fake = await startFakeAiServer();
	try {
		await withCaseServer("side-chat-ask", {}, async (server) => {
			const base = server.url;
			await configureFakeProvider(base, fake);
			const { chatId, anchor } = await createChatWithReply(base, fake);
			assert.equal(fake.state.chatRequests, 1);

			const gate = createGate();
			fake.enqueue({ chunks: ["Side ", "answer!"], gate, gateAfter: 1 });
			const stream = openAsk(base, chatId, { anchor, text: "What does that mean?" });
			let threadId;
			try {
				const response = await stream.headers();
				assertNdjsonHeaders(response);

				const first = await stream.next();
				assert.equal(first.type, "thread");
				const thread = first.thread;
				assert.match(thread.id, /^side_/);
				assert.deepEqual(thread.anchor, anchor);
				assert.equal(thread.open, true);
				assert.equal(typeof thread.createdAt, "string");
				assert.equal(thread.messages.length, 1);
				assert.equal(thread.messages[0].role, "user");
				assert.equal(thread.messages[0].text, "What does that mean?");
				threadId = thread.id;

				const initialText = await stream.next();
				assert.deepEqual(initialText, { type: "text", text: "" });

				await fake.waitForChatRequest(1);
				gate.release();
				const rest = await stream.collectAll(5000);
				const done = rest[rest.length - 1];
				assert.equal(done.type, "done");
				assert.ok(rest.slice(0, -1).every((item) => item.type === "text"));
				const texts = rest.filter((item) => item.type === "text");
				assert.equal(texts[texts.length - 1].text, "Side answer!");
				assert.equal(done.thread.id, thread.id);
				assert.deepEqual(done.thread.anchor, anchor);
				assert.equal(done.thread.open, true);
				assert.equal(done.thread.messages.length, 2);
				assert.equal(done.thread.messages[1].role, "assistant");
				assert.equal(done.thread.messages[1].text, "Side answer!");
				assert.equal(done.thread.messages[1].model, `custom:${FAKE_MODEL_ID}`);
				assert.equal(done.thread.messages[1].stopped, undefined);
				assert.equal(done.thread.messages[1].error, undefined);
			} finally {
				await stream.close();
			}

			const listed = await getJson(base, `/api/chats/${chatId}/side-chats`);
			assert.deepEqual(listed.answering, {});
			assert.equal(listed.threads.length, 1);
			const persisted = listed.threads[0];
			assert.equal(persisted.id, threadId);
			assert.deepEqual(persisted.anchor, anchor);
			assert.equal(persisted.open, true);
			assert.deepEqual(
				persisted.messages.map((message) => [message.role, message.text]),
				[
					["user", "What does that mean?"],
					["assistant", "Side answer!"],
				],
			);
			assert.equal(persisted.messages[1].model, `custom:${FAKE_MODEL_ID}`);

			const watch = openNdjson(base, `/api/chats/${chatId}/side-chats/${threadId}`);
			try {
				const response = await watch.headers();
				assertNdjsonHeaders(response);
				const frames = await watch.collectAll();
				assert.deepEqual(
					frames.map((frame) => frame.type),
					["thread", "done"],
				);
				assert.deepEqual(frames[0].thread, persisted);
				assert.deepEqual(frames[1].thread, persisted);
			} finally {
				await watch.close();
			}

			const closed = await call(base, "PATCH", `/api/chats/${chatId}/side-chats/${threadId}`, {
				body: { open: false },
			});
			assertJsonResponse(closed);
			assert.equal(closed.body.thread.open, false);
			assert.equal((await getJson(base, `/api/chats/${chatId}/side-chats`)).threads[0].open, false);

			const reopened = await call(base, "PATCH", `/api/chats/${chatId}/side-chats/${threadId}`, {
				body: { open: true },
			});
			assertJsonResponse(reopened);
			assert.equal(reopened.body.thread.open, true);
			assert.equal((await getJson(base, `/api/chats/${chatId}/side-chats`)).threads[0].open, true);

			const stopIdle = await call(base, "POST", `/api/chats/${chatId}/side-chats/${threadId}/stop`);
			assertJsonResponse(stopIdle, 409);
			assert.deepEqual(stopIdle.body, { error: "No side answer is running" });
			assert.equal(fake.state.chatRequests, 2);
		});
	} finally {
		await fake.close();
	}
});

test("side-chat ask, watch, patch, and stop refusals leave the chat unchanged", { skip }, async () => {
	const fake = await startFakeAiServer();
	try {
		await withCaseServer("side-chat-refusals", {}, async (server) => {
			const base = server.url;
			await configureFakeProvider(base, fake);
			const created = await call(base, "POST", "/api/chats", { body: { title: "Side Refusals" } });
			assertJsonResponse(created);
			const chatId = created.body.id;
			const anchor = { messageId: "msg_nope", partId: "msg_nope-t0", blockIndex: 0, blockText: "x" };

			const unknownChat = await call(base, "POST", "/api/chats/nope/side-chats", {
				body: { anchor, text: "hi" },
			});
			assertJsonResponse(unknownChat, 404);
			assert.deepEqual(unknownChat.body, { error: "Unknown chat" });

			const missingTarget = await call(base, "POST", `/api/chats/${chatId}/side-chats`, {
				body: { text: "hi" },
			});
			assertJsonResponse(missingTarget, 400);
			assert.deepEqual(missingTarget.body, { error: "either threadId or anchor is required" });

			const emptyText = await call(base, "POST", `/api/chats/${chatId}/side-chats`, {
				body: { anchor, text: "   " },
			});
			assertJsonResponse(emptyText, 400);
			assert.deepEqual(emptyText.body, { error: "text must be a non-empty string" });

			const malformed = await call(base, "POST", `/api/chats/${chatId}/side-chats`, {
				body: "{bad",
				raw: true,
				headers: { "content-type": "application/json" },
			});
			assertJsonResponse(malformed, 400);
			assert.deepEqual(malformed.body, { error: "body must be an object" });

			const badAnchor = await call(base, "POST", `/api/chats/${chatId}/side-chats`, {
				body: { anchor, text: "hi" },
			});
			assertJsonResponse(badAnchor, 400);
			assert.deepEqual(badAnchor.body, { error: "The source is not a teaching segment in this session" });

			const unknownThread = await call(base, "POST", `/api/chats/${chatId}/side-chats`, {
				body: { threadId: "side_nope", text: "hi" },
			});
			assertJsonResponse(unknownThread, 404);
			assert.deepEqual(unknownThread.body, { error: "Unknown side conversation" });

			const listUnknown = await call(base, "GET", "/api/chats/nope/side-chats");
			assertJsonResponse(listUnknown, 404);
			assert.deepEqual(listUnknown.body, { error: "Unknown chat" });

			const watchUnknownChat = await call(base, "GET", "/api/chats/nope/side-chats/side_nope");
			assertJsonResponse(watchUnknownChat, 404);
			assert.deepEqual(watchUnknownChat.body, { error: "Unknown chat" });

			const watchUnknownThread = await call(base, "GET", `/api/chats/${chatId}/side-chats/side_nope`);
			assertJsonResponse(watchUnknownThread, 404);
			assert.deepEqual(watchUnknownThread.body, { error: "Unknown side conversation" });

			const patchBad = await call(base, "PATCH", `/api/chats/${chatId}/side-chats/side_nope`, {
				body: { open: "yes" },
			});
			assertJsonResponse(patchBad, 400);
			assert.deepEqual(patchBad.body, { error: "open must be a boolean" });

			const patchUnknown = await call(base, "PATCH", `/api/chats/${chatId}/side-chats/side_nope`, {
				body: { open: false },
			});
			assertJsonResponse(patchUnknown, 404);
			assert.deepEqual(patchUnknown.body, { error: "Unknown side thread" });

			const stopUnknown = await call(base, "POST", `/api/chats/${chatId}/side-chats/side_nope/stop`);
			assertJsonResponse(stopUnknown, 409);
			assert.deepEqual(stopUnknown.body, { error: "No side answer is running" });

			const listed = await getJson(base, `/api/chats/${chatId}/side-chats`);
			assert.deepEqual(listed, { threads: [], answering: {} });
			const detail = await getJson(base, `/api/chats/${chatId}`);
			assert.deepEqual(detail.sideChats ?? [], []);
			assert.equal(fake.state.chatRequests, 0);
		});
	} finally {
		await fake.close();
	}
});

test("POST .../stop aborts a running side answer and persists the stopped partial", { skip }, async () => {
	const fake = await startFakeAiServer();
	try {
		await withCaseServer("side-chat-stop", {}, async (server) => {
			const base = server.url;
			await configureFakeProvider(base, fake);
			const { chatId, anchor } = await createChatWithReply(base, fake);
			assert.equal(fake.state.chatRequests, 1);

			const gate = createGate();
			fake.enqueue({ chunks: ["Partial ", "side"], gate, gateAfter: 1 });
			const ask = openAsk(base, chatId, { anchor, text: "First question" });
			let threadId;
			try {
				const response = await ask.headers();
				assertNdjsonHeaders(response);
				const first = await ask.next();
				assert.equal(first.type, "thread");
				threadId = first.thread.id;
				const initialText = await ask.next();
				assert.deepEqual(initialText, { type: "text", text: "" });

				await fake.waitForChatRequest(1);
				const partial = await ask.collectUntil(
					(item) => item.type === "text" && item.text === "Partial ",
					5000,
				);
				assert.equal(partial[partial.length - 1].text, "Partial ");

				const busy = await call(base, "POST", `/api/chats/${chatId}/side-chats`, {
					body: { threadId, text: "Again" },
				});
				assertJsonResponse(busy, 409);
				assert.deepEqual(busy.body, { error: "This side conversation is still being answered" });
				assert.equal(fake.state.chatRequests, 2);

				const watch = openNdjson(base, `/api/chats/${chatId}/side-chats/${threadId}`);
				try {
					const watchResponse = await watch.headers();
					assertNdjsonHeaders(watchResponse);
					const watchThread = await watch.next();
					assert.equal(watchThread.type, "thread");
					assert.equal(watchThread.thread.id, threadId);
					const watchText = await watch.next();
					assert.deepEqual(watchText, { type: "text", text: "Partial " });

					const stopped = await call(base, "POST", `/api/chats/${chatId}/side-chats/${threadId}/stop`);
					assertJsonResponse(stopped);
					assert.deepEqual(stopped.body, { ok: true });
					const sideRequest = fake.state.requests[1];
					await waitForAbort(sideRequest);
					assert.equal(sideRequest.abortedFlag, true);

					const askRest = await ask.collectAll(5000);
					const askDone = askRest[askRest.length - 1];
					assert.equal(askDone.type, "done");
					assert.ok(askRest.slice(0, -1).every((item) => item.type === "text"));
					assert.equal(askDone.thread.messages.length, 2);
					assert.equal(askDone.thread.messages[1].role, "assistant");
					assert.equal(askDone.thread.messages[1].text, "Partial ");
					assert.equal(askDone.thread.messages[1].stopped, true);

					const watchRest = await watch.collectAll(5000);
					const watchDone = watchRest[watchRest.length - 1];
					assert.equal(watchDone.type, "done");
					assert.ok(watchRest.slice(0, -1).every((item) => item.type === "text"));
					assert.equal(watchDone.thread.messages[1].text, "Partial ");
					assert.equal(watchDone.thread.messages[1].stopped, true);
				} finally {
					await watch.close();
				}
			} finally {
				await ask.close();
			}

			const listed = await getJson(base, `/api/chats/${chatId}/side-chats`);
			assert.deepEqual(listed.answering, {});
			assert.equal(listed.threads.length, 1);
			const messages = listed.threads[0].messages;
			assert.deepEqual(
				messages.map((message) => [message.role, message.text]),
				[
					["user", "First question"],
					["assistant", "Partial "],
				],
			);
			assert.equal(messages[1].stopped, true);
			assert.equal(fake.state.chatRequests, 2);

			const stopAgain = await call(base, "POST", `/api/chats/${chatId}/side-chats/${threadId}/stop`);
			assertJsonResponse(stopAgain, 409);
			assert.deepEqual(stopAgain.body, { error: "No side answer is running" });
		});
	} finally {
		await fake.close();
	}
});

test("side-chat completion reaches every attached watcher", { skip }, async () => {
	const fake = await startFakeAiServer();
	try {
		await withCaseServer("side-chat-watch-race", {}, async (server) => {
			const base = server.url;
			await configureFakeProvider(base, fake);
			const { chatId, anchor } = await createChatWithReply(base, fake);

			const gate = createGate();
			const firstChunk = "Side ";
			const finalChunk = `${"x".repeat(1024 * 1024)}!`;
			const expectedText = `${firstChunk}${finalChunk}`;
			fake.enqueue({ chunks: [firstChunk, finalChunk], gate, gateAfter: 1 });
			const ask = openAsk(base, chatId, { anchor, text: "What does that mean?" });
			const watches = [];
			try {
				const response = await ask.headers();
				assertNdjsonHeaders(response);
				const first = await ask.next();
				assert.equal(first.type, "thread");
				const threadId = first.thread.id;
				const initialText = await ask.next();
				assert.deepEqual(initialText, { type: "text", text: "" });

				await fake.waitForChatRequest(1);
				const partial = await ask.collectUntil(
					(item) => item.type === "text" && item.text === firstChunk,
					5000,
				);
				assert.equal(partial[partial.length - 1].text, firstChunk);

				const WATCHERS = 60;
				for (let i = 0; i < WATCHERS; i += 1) {
					watches.push(openNdjson(base, `/api/chats/${chatId}/side-chats/${threadId}`));
				}
				await Promise.all(
					watches.map(async (watch) => {
						const headers = await watch.headers(8000);
						assertNdjsonHeaders(headers);
					}),
				);

				await Promise.all(
					watches.map(async (watch) => {
						const snapshotThread = await watch.next(8000);
						assert.equal(snapshotThread.type, "thread");
						const snapshotText = await watch.next(8000);
						assert.deepEqual(snapshotText, { type: "text", text: firstChunk });
					}),
				);

				gate.release();
				const results = await Promise.all(watches.map((watch) => watch.collectAll(5000)));
				for (const frames of results) {
					const done = frames[frames.length - 1];
					assert.equal(done?.type, "done");
					assert.equal(done.thread.id, threadId);
					assert.equal(done.thread.messages[1].text, expectedText);
				}

				const askRest = await ask.collectAll(5000);
				const askDone = askRest[askRest.length - 1];
				assert.equal(askDone.type, "done");
			} finally {
				gate.release();
				await Promise.allSettled(watches.map((watch) => watch.close()));
				await ask.close();
			}
		});
	} finally {
		await fake.close();
	}
});

test("more than four side answers run concurrently", { skip }, async () => {
	const fake = await startFakeAiServer();
	try {
		await withCaseServer("side-chat-concurrency", {}, async (server) => {
			const base = server.url;
			await configureFakeProvider(base, fake);
			const chats = [];
			for (let i = 0; i < 5; i += 1) {
				chats.push(await createChatWithReply(base, fake));
			}
			assert.equal(fake.state.chatRequests, 5);

			const gates = [];
			for (let i = 0; i < 5; i += 1) {
				const gate = createGate();
				gates.push(gate);
				fake.enqueue({ chunks: [`Side ${i + 1}!`], gate, gateAfter: 1 });
			}
			const asks = chats.map(({ chatId, anchor }, i) =>
				openAsk(base, chatId, { anchor, text: `Question ${i + 1}` }),
			);
			try {
				for (let i = 0; i < 5; i += 1) {
					await fake.waitForChatRequest(5 + i, 3000);
				}
				for (const gate of gates) gate.release();
				const results = await Promise.all(asks.map((ask) => ask.collectAll(8000)));
				const texts = [];
				const threadIds = new Set();
				for (const frames of results) {
					const done = frames[frames.length - 1];
					assert.equal(done.type, "done");
					assert.equal(done.thread.messages.length, 2);
					texts.push(done.thread.messages[1].text);
					threadIds.add(done.thread.id);
				}
				assert.equal(threadIds.size, 5);
				assert.deepEqual(texts.sort(), ["Side 1!", "Side 2!", "Side 3!", "Side 4!", "Side 5!"]);
			} finally {
				for (const gate of gates) gate.release();
				await Promise.allSettled(asks.map((ask) => ask.close()));
			}
		});
	} finally {
		await fake.close();
	}
});
