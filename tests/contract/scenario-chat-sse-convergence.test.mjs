import assert from "node:assert/strict";
import { test } from "node:test";
import { withCaseServer } from "./lib/env.mjs";
import { call, getJson } from "./lib/http.mjs";
import { assertJsonResponse } from "./lib/normalize.mjs";
import { mulberry32, resolveSeed } from "./lib/seed.mjs";
import { assertSseHeaders, openSse, parseSseData } from "./lib/streams.mjs";

const SPAWNED = process.env.CONTRACT_SPAWNED === "1";
const skip = !SPAWNED;

function listChats(base) {
	return call(base, "GET", "/api/chats");
}

function assertChatListShape(response, knownIds) {
	assertJsonResponse(response);
	assert.ok(Array.isArray(response.body.chats), "chats must be an array");
	const ids = new Set();
	for (const chat of response.body.chats) {
		assert.equal(typeof chat.id, "string");
		assert.equal(typeof chat.title, "string");
		assert.ok(!ids.has(chat.id), `duplicate chat id ${chat.id} in list`);
		ids.add(chat.id);
		assert.ok(knownIds.has(chat.id), `unexpected chat id ${chat.id} in list`);
	}
	return response.body.chats;
}

function sortedEntries(map) {
	return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
}

async function openEvents(base) {
	const warmIds = [];
	for (let attempt = 0; attempt < 5; attempt += 1) {
		const stream = openSse(base, "/api/events");
		try {
			const created = await call(base, "POST", "/api/chats", { body: { title: `warm-${attempt}` } });
			assertJsonResponse(created);
			warmIds.push(created.body.id);
			await stream.collectUntil((frame) => frame.event === "chats-changed", 1500);
			const response = await stream.headers();
			assertSseHeaders(response);
			return { stream, warmIds };
		} catch (error) {
			await stream.close();
			if (error?.code === "ERR_ASSERTION") throw error;
		}
	}
	throw new Error("expected /api/events to deliver a chats-changed frame");
}

test("chat create/rename/delete converge with /api/events under overlapping refreshes", { skip }, async () => {
	const seed = resolveSeed("chat-sse-convergence");
	const rand = mulberry32(seed);
	await withCaseServer("scenario-chat-sse", {}, async (server) => {
		const base = server.url;
		const { stream, warmIds } = await openEvents(base);
		try {
			const initial = await listChats(base);
			assertJsonResponse(initial);
			const model = new Map(initial.body.chats.map((chat) => [chat.id, chat.title]));
			const knownIds = new Set(model.keys());
			const mutableIds = new Set(warmIds);
			const deletedIds = new Set();

			const nextFrame = async () => {
				const frame = await stream.next(5000);
				assert.ok(frame, "expected a chats-changed frame");
				assert.equal(frame.event, "chats-changed");
				assert.deepEqual(parseSseData(frame), {});
			};

			const steps = 14;
			for (let step = 0; step < steps; step += 1) {
				const roll = rand();
				const ids = [...mutableIds];
				if (roll < 0.35 || ids.length === 0) {
					const title = `Created-${step}-${Math.floor(rand() * 1e6)}`;
					const [created, refresh] = await Promise.all([
						call(base, "POST", "/api/chats", { body: { title } }),
						listChats(base),
					]);
					assertJsonResponse(created);
					assert.equal(created.body.title, title);
					assert.match(created.body.id, /^chat_/);
					knownIds.add(created.body.id);
					const snapshot = assertChatListShape(refresh, knownIds);
					for (const chat of snapshot) {
						if (chat.id === created.body.id) assert.equal(chat.title, title);
					}
					await nextFrame();
					model.set(created.body.id, title);
					mutableIds.add(created.body.id);
				} else if (roll < 0.7) {
					const id = ids[Math.floor(rand() * ids.length)];
					const oldTitle = model.get(id);
					const title = `Renamed-${step}-${Math.floor(rand() * 1e6)}`;
					const [renamed, refresh] = await Promise.all([
						call(base, "PUT", `/api/chats/${id}`, { body: { title } }),
						listChats(base),
					]);
					assertJsonResponse(renamed);
					assert.deepEqual(renamed.body, { title });
					const snapshot = assertChatListShape(refresh, knownIds);
					for (const chat of snapshot) {
						if (chat.id === id) {
							assert.ok(
								chat.title === oldTitle || chat.title === title,
								`overlapping refresh returned torn title "${chat.title}" for ${id}`,
							);
						}
					}
					await nextFrame();
					model.set(id, title);
				} else if (roll < 0.9) {
					const id = ids[Math.floor(rand() * ids.length)];
					const oldTitle = model.get(id);
					const [deleted, refresh] = await Promise.all([
						call(base, "DELETE", `/api/chats/${id}?mode=preserve`),
						listChats(base),
					]);
					assertJsonResponse(deleted);
					assert.equal(deleted.body.ok, true);
					const snapshot = assertChatListShape(refresh, knownIds);
					for (const chat of snapshot) {
						if (chat.id === id) assert.equal(chat.title, oldTitle);
					}
					await nextFrame();
					model.delete(id);
					mutableIds.delete(id);
					deletedIds.add(id);
				} else {
					const refresh = await listChats(base);
					const snapshot = assertChatListShape(refresh, knownIds);
					assert.deepEqual(
						snapshot.map((chat) => [chat.id, chat.title]).sort((a, b) => a[0].localeCompare(b[0])),
						sortedEntries(model),
						"quiet refresh must match the converged chat model",
					);
				}
			}

			const finalList = await listChats(base);
			const finalChats = assertChatListShape(finalList, knownIds);
			assert.deepEqual(
				finalChats.map((chat) => [chat.id, chat.title]).sort((a, b) => a[0].localeCompare(b[0])),
				sortedEntries(model),
			);
			for (const [id, title] of model) {
				const detail = await getJson(base, `/api/chats/${id}`);
				assert.equal(detail.title, title);
			}
			for (const id of deletedIds) {
				const gone = await call(base, "GET", `/api/chats/${id}`);
				assertJsonResponse(gone, 404);
			}

			// No extra chats-changed frames were queued: the next event is a different type.
			const sentinel = await call(base, "POST", "/api/graph/sources", {
				body: { action: "create-folder", name: "Convergence Sentinel", parentId: null },
			});
			assertJsonResponse(sentinel);
			const sentinelFrame = await stream.next(5000);
			assert.ok(sentinelFrame, "expected a sources-changed frame");
			assert.equal(sentinelFrame.event, "sources-changed");
			assert.deepEqual(parseSseData(sentinelFrame), {});
		} finally {
			await stream.close();
		}
	});
});
