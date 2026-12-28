import assert from "node:assert/strict";
import { test } from "node:test";
import { waitForTurnSettled } from "./lib/chat.mjs";
import { withCaseServer } from "./lib/env.mjs";
import { configureFakeProvider, createGate, startFakeAiServer } from "./lib/fake-ai.mjs";
import { call, getJson } from "./lib/http.mjs";
import { assertJsonResponse } from "./lib/normalize.mjs";
import { mulberry32, resolveSeed } from "./lib/seed.mjs";
import { assertSseHeaders, openSse, parseSseData } from "./lib/streams.mjs";

const SPAWNED = process.env.CONTRACT_SPAWNED === "1";
const skip = !SPAWNED;

function frameType(frame) {
	return frame.data === "[DONE]" ? "[DONE]" : parseSseData(frame).type;
}

function assistantText(message) {
	return message.content
		.filter((part) => part.type === "text")
		.map((part) => part.text)
		.join("");
}

function assertStreamTerminal(frames, label) {
	assert.ok(frames.length >= 1, `${label}: stream returned no frames`);
	const last = frames[frames.length - 1];
	assert.equal(last.data, "[DONE]", `${label}: stream must end with [DONE]`);
	const types = frames.map(frameType);
	if (types.length === 2 && types[0] === "turn-settled") return "idle";
	assert.ok(types.includes("agent_end"), `${label}: running-turn stream must include agent_end, got ${types.join(",")}`);
	assert.equal(types[types.length - 2], "agent_end", `${label}: agent_end must precede [DONE]`);
	return "turn";
}

async function assertIdleStream(base, chatId) {
	const stream = openSse(base, `/api/chats/${chatId}/stream`);
	try {
		const response = await stream.headers(5000);
		assertSseHeaders(response);
		const frames = await stream.collectAll(5000);
		assert.deepEqual(frames.map(frameType), ["turn-settled", "[DONE]"]);
	} finally {
		await stream.close();
	}
}

test("concurrent POST /api/chat admits one turn and rejects the other with 409", { skip }, async () => {
	const fake = await startFakeAiServer();
	try {
		await withCaseServer("scenario-turn-double-start", {}, async (server) => {
			const base = server.url;
			await configureFakeProvider(base, fake);
			const created = await call(base, "POST", "/api/chats", { body: { title: "Double Start" } });
			assertJsonResponse(created);
			const chatId = created.body.id;

			const gate = createGate();
			fake.enqueue({ chunks: ["One ", "reply"], gate, gateAfter: 1 });
			const [a, b] = await Promise.all([
				call(base, "POST", "/api/chat", { body: { chatId, input: { type: "text", text: "first" } } }),
				call(base, "POST", "/api/chat", { body: { chatId, input: { type: "text", text: "second" } } }),
			]);
			const statuses = [a.status, b.status].sort((x, y) => x - y);
			assert.deepEqual(statuses, [200, 409]);
			const accepted = a.status === 200 ? a : b;
			const rejected = a.status === 409 ? a : b;
			assert.deepEqual(accepted.body, { ok: true });
			assert.deepEqual(rejected.body, { error: "A turn is already running for this session" });

			const prompt = accepted === a ? "first" : "second";
			const request = await fake.waitForChatRequest(0);
			assert.equal(fake.state.chatRequests, 1);
			assert.ok(
				request.body.messages.some(
					(message) => message.role === "user" && JSON.stringify(message.content).includes(prompt),
				),
				"provider must receive the accepted prompt",
			);

			gate.release();
			const detail = await waitForTurnSettled(base, chatId);
			assert.equal(detail.turnInFlight, false);
			assert.deepEqual(
				detail.messages.map((message) => message.role),
				["user", "assistant"],
			);
			assert.equal(detail.messages[0].content, prompt);
			assert.equal(assistantText(detail.messages[1]), "One reply");
			assert.equal(detail.messages[1].stopReason, "stop");
			assert.equal(fake.state.chatRequests, 1);
			await assertIdleStream(base, chatId);
		});
	} finally {
		await fake.close();
	}
});

test("concurrent start, stream, and abort keep legal statuses and settle cleanly", { skip }, async () => {
	const fake = await startFakeAiServer();
	try {
		await withCaseServer("scenario-turn-race", {}, async (server) => {
			const base = server.url;
			await configureFakeProvider(base, fake);
			const created = await call(base, "POST", "/api/chats", { body: { title: "Start Stream Abort" } });
			assertJsonResponse(created);
			const chatId = created.body.id;

			const gate = createGate();
			fake.enqueue({ chunks: ["Partial ", "rest"], gate, gateAfter: 1 });
			const stream = openSse(base, `/api/chats/${chatId}/stream`);
			let started;
			let aborted;
			try {
				[started, aborted] = await Promise.all([
					call(base, "POST", "/api/chat", { body: { chatId, input: { type: "text", text: "race" } } }),
					call(base, "POST", "/api/activity/abort", { body: { kind: "turn", id: chatId } }),
				]);
				assert.ok([200, 409].includes(started.status), `unexpected start status ${started.status}`);
				if (started.status === 200) assert.deepEqual(started.body, { ok: true });
				else assert.deepEqual(started.body, { error: "A turn is already running for this session" });
				assert.ok([200, 409].includes(aborted.status), `unexpected abort status ${aborted.status}`);
				if (aborted.status === 200) assert.deepEqual(aborted.body, { ok: true });
				else assert.deepEqual(aborted.body, { ok: false, reason: "not_running" });

				gate.release();
				const response = await stream.headers(5000);
				assertSseHeaders(response);
				const frames = await stream.collectAll(5000);
				assertStreamTerminal(frames, "race stream");
			} finally {
				await stream.close();
			}

			const detail = await waitForTurnSettled(base, chatId);
			assert.equal(detail.turnInFlight, false);
			if (started.status === 200) {
				assert.deepEqual(
					detail.messages.map((message) => message.role),
					["user", "assistant"],
				);
				assert.equal(detail.messages[0].content, "race");
				assert.ok(
					["stop", "aborted"].includes(detail.messages[1].stopReason),
					`unexpected stopReason ${detail.messages[1].stopReason}`,
				);
			} else {
				assert.deepEqual(detail.messages, []);
			}

			await assertIdleStream(base, chatId);
			const again = await call(base, "POST", "/api/activity/abort", { body: { kind: "turn", id: chatId } });
			assertJsonResponse(again, 409);
			assert.deepEqual(again.body, { ok: false, reason: "not_running" });
		});
	} finally {
		await fake.close();
	}
});

test("race branch handles abort before and after turn registration", { skip }, async () => {
	const fake = await startFakeAiServer();
	try {
		await withCaseServer("scenario-turn-race-orderings", {}, async (server) => {
			const base = server.url;
			await configureFakeProvider(base, fake);
			const created = await call(base, "POST", "/api/chats", { body: { title: "Race Orderings" } });
			assertJsonResponse(created);
			const chatId = created.body.id;

			// Ordering A: abort lands before the turn registers (409); the idle stream
			// returns turn-settled, then the turn runs to completion.
			const idleStream = openSse(base, `/api/chats/${chatId}/stream`);
			try {
				const response = await idleStream.headers(5000);
				assertSseHeaders(response);
				const frames = await idleStream.collectAll(5000);
				assert.deepEqual(frames.map(frameType), ["turn-settled", "[DONE]"]);
			} finally {
				await idleStream.close();
			}
			const earlyAbort = await call(base, "POST", "/api/activity/abort", { body: { kind: "turn", id: chatId } });
			assertJsonResponse(earlyAbort, 409);
			assert.deepEqual(earlyAbort.body, { ok: false, reason: "not_running" });

			const gateA = createGate();
			fake.enqueue({ chunks: ["First ", "reply"], gate: gateA, gateAfter: 1 });
			const startedA = await call(base, "POST", "/api/chat", {
				body: { chatId, input: { type: "text", text: "first" } },
			});
			assertJsonResponse(startedA);
			assert.deepEqual(startedA.body, { ok: true });
			await fake.waitForChatRequest(0);
			gateA.release();
			const detailA = await waitForTurnSettled(base, chatId);
			assert.deepEqual(
				detailA.messages.map((message) => message.role),
				["user", "assistant"],
			);
			assert.equal(detailA.messages[1].stopReason, "stop");

			// Ordering B: abort lands after the turn registers (200); the attached
			// stream ends with agent_end + [DONE] and the partial reply is aborted.
			const gateB = createGate();
			fake.enqueue({ chunks: ["Second ", "reply"], gate: gateB, gateAfter: 1 });
			const startedB = await call(base, "POST", "/api/chat", {
				body: { chatId, input: { type: "text", text: "second" } },
			});
			assertJsonResponse(startedB);
			assert.deepEqual(startedB.body, { ok: true });
			await fake.waitForChatRequest(1);
			const runningStream = openSse(base, `/api/chats/${chatId}/stream`);
			try {
				const aborted = await call(base, "POST", "/api/activity/abort", { body: { kind: "turn", id: chatId } });
				assertJsonResponse(aborted);
				assert.deepEqual(aborted.body, { ok: true });
				gateB.release();
				const response = await runningStream.headers(5000);
				assertSseHeaders(response);
				const frames = await runningStream.collectAll(5000);
				assertStreamTerminal(frames, "abort-after-registration stream");
			} finally {
				await runningStream.close();
			}
			const detailB = await waitForTurnSettled(base, chatId);
			assert.deepEqual(
				detailB.messages.map((message) => message.role),
				["user", "assistant", "user", "assistant"],
			);
			assert.equal(detailB.messages[3].stopReason, "aborted");
			await assertIdleStream(base, chatId);
		});
	} finally {
		await fake.close();
	}
});

test("randomized turn contention keeps single-turn exclusivity and clean settle", { skip }, async () => {
	const seed = resolveSeed("turn-contention");
	const rand = mulberry32(seed);
	const fake = await startFakeAiServer();
	try {
		await withCaseServer("scenario-turn-random", {}, async (server) => {
			const base = server.url;
			await configureFakeProvider(base, fake);
			const created = await call(base, "POST", "/api/chats", { body: { title: "Random Contention" } });
			assertJsonResponse(created);
			const chatId = created.body.id;

			let acceptedStarts = 0;
			let rejectedStarts = 0;
			let abortsOk = 0;
			let aborts409 = 0;
			let streamsStarted = 0;
			let streamsSettled = 0;
			const unexpected = [];

			const startTurn = async (text) => {
				const res = await call(base, "POST", "/api/chat", { body: { chatId, input: { type: "text", text } } });
				if (res.status === 200) {
					assert.deepEqual(res.body, { ok: true });
					acceptedStarts += 1;
				} else if (res.status === 409) {
					assert.deepEqual(res.body, { error: "A turn is already running for this session" });
					rejectedStarts += 1;
				} else {
					unexpected.push(`start:${res.status}`);
				}
				return res;
			};
			const abortTurn = async () => {
				const res = await call(base, "POST", "/api/activity/abort", { body: { kind: "turn", id: chatId } });
				if (res.status === 200) {
					assert.deepEqual(res.body, { ok: true });
					abortsOk += 1;
				} else if (res.status === 409) {
					assert.deepEqual(res.body, { ok: false, reason: "not_running" });
					aborts409 += 1;
				} else {
					unexpected.push(`abort:${res.status}`);
				}
				return res;
			};
			const attachStream = async (label) => {
				streamsStarted += 1;
				const stream = openSse(base, `/api/chats/${chatId}/stream`);
				try {
					const response = await stream.headers(5000);
					assertSseHeaders(response);
					const frames = await stream.collectAll(5000);
					assertStreamTerminal(frames, label);
					streamsSettled += 1;
				} finally {
					await stream.close();
				}
			};

			const steps = 10;
			for (let step = 0; step < steps; step += 1) {
				const roll = step === 0 ? 0 : rand();
				fake.reset();
				const gate = createGate();
				if (roll < 0.25 || roll >= 0.6) {
					fake.enqueue({ chunks: [`Reply-${step} `, "done"], gate, gateAfter: 1 });
				}
				if (roll < 0.25) {
					await startTurn(`start-${step}`);
				} else if (roll < 0.45) {
					await attachStream(`stream step ${step}`);
				} else if (roll < 0.6) {
					await abortTurn();
				} else if (roll < 0.8) {
					const [a, b] = await Promise.all([startTurn(`double-a-${step}`), startTurn(`double-b-${step}`)]);
					const statuses = [a.status, b.status].sort((x, y) => x - y);
					assert.deepEqual(statuses, [200, 409], `double start at step ${step} must admit exactly one turn`);
				} else {
					const stream = openSse(base, `/api/chats/${chatId}/stream`);
					streamsStarted += 1;
					try {
						const [started, aborted] = await Promise.all([startTurn(`race-${step}`), abortTurn()]);
						assert.ok([200, 409].includes(started.status));
						assert.ok([200, 409].includes(aborted.status));
						gate.release();
						const response = await stream.headers(5000);
						assertSseHeaders(response);
						const frames = await stream.collectAll(5000);
						assertStreamTerminal(frames, `race stream step ${step}`);
						streamsSettled += 1;
					} finally {
						await stream.close();
					}
				}
				gate.release();
				const detail = await waitForTurnSettled(base, chatId);
				assert.equal(detail.turnInFlight, false, `turn still in flight after step ${step}`);
			}

			assert.deepEqual(unexpected, [], `unexpected HTTP statuses: ${unexpected.join(", ")}`);
			assert.equal(streamsSettled, streamsStarted, "every attached stream must settle");
			assert.ok(acceptedStarts >= 1, "scenario must have accepted at least one turn");

			const detail = await getJson(base, `/api/chats/${chatId}`);
			assert.equal(detail.turnInFlight, false);
			const roles = detail.messages.map((message) => message.role);
			assert.equal(roles.length, acceptedStarts * 2, `expected ${acceptedStarts * 2} messages, got ${roles.length}`);
			for (let i = 0; i < roles.length; i += 2) {
				assert.equal(roles[i], "user");
				assert.equal(roles[i + 1], "assistant");
			}
			for (const message of detail.messages.filter((m) => m.role === "assistant")) {
				assert.ok(
					["stop", "aborted"].includes(message.stopReason),
					`unexpected stopReason ${message.stopReason}`,
				);
			}
			assert.ok(fake.state.chatRequests <= acceptedStarts, "provider must not be called more than accepted turns");
			assert.ok(
				acceptedStarts - fake.state.chatRequests <= abortsOk,
				"only aborted turns may skip the provider call",
			);

			await assertIdleStream(base, chatId);
			const finalAbort = await call(base, "POST", "/api/activity/abort", { body: { kind: "turn", id: chatId } });
			assertJsonResponse(finalAbort, 409);
			assert.deepEqual(finalAbort.body, { ok: false, reason: "not_running" });
		});
	} finally {
		await fake.close();
	}
});
