import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { waitForTurnSettled } from "./lib/chat.mjs";
import { withCaseServer } from "./lib/env.mjs";
import { FAKE_REPLY_CHUNKS, configureFakeProvider, startFakeAiServer } from "./lib/fake-ai.mjs";
import { call, getJson } from "./lib/http.mjs";
import { assertContentType, assertJsonResponse } from "./lib/normalize.mjs";

const SPAWNED = process.env.CONTRACT_SPAWNED === "1";
const skip = !SPAWNED;

const GOLDEN_TEACH = "chat_mv27rrra_feff23b6";
const GOLDEN_TITLE = "test session, no probing or teaching required. follow my orders:…";
const GOLDEN_SLUG = "test-session-no-probing-or-teaching-required-follow-my-order";

const PNG_1X1 = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
	"base64",
);

test("GET /api/chats/:id/markdown exports the learner record with a slugged attachment filename", { skip }, async () => {
	await withCaseServer("chats-markdown", {}, async (server) => {
		const base = server.url;

		const unknown = await call(base, "GET", "/api/chats/nope/markdown");
		assertJsonResponse(unknown, 404);
		assert.deepEqual(unknown.body, { error: "Unknown chat" });

		const golden = await call(base, "GET", `/api/chats/${GOLDEN_TEACH}/markdown`);
		assert.equal(golden.status, 200);
		assertContentType(golden, "text/markdown");
		assert.equal(golden.headers.get("content-type"), "text/markdown; charset=utf-8");
		assert.equal(
			golden.headers.get("content-disposition"),
			`attachment; filename="${GOLDEN_SLUG}.md"; filename*=UTF-8''${GOLDEN_SLUG}.md`,
		);
		const lines = golden.text.split("\n");
		assert.equal(lines[0], `# ${GOLDEN_TITLE}`);
		assert.equal(lines[1], "");
		assert.equal(lines[2], "**Created:** 2026-10-10T09:50:47+00:00");
		assert.ok(golden.text.includes("### Learner · 2026-10-10T"), "expected learner blocks with UTC timestamps");
		assert.ok(golden.text.includes("### Teacher · 2026-10-10T"), "expected teacher blocks with UTC timestamps");
		assert.equal(golden.text.includes("msg_"), false, "export must not include message id anchors");

		const unicode = await call(base, "POST", "/api/chats", { body: { title: "Café — Notes!" } });
		assertJsonResponse(unicode);
		const unicodeMd = await call(base, "GET", `/api/chats/${unicode.body.id}/markdown`);
		assert.equal(unicodeMd.status, 200);
		assert.equal(
			unicodeMd.headers.get("content-disposition"),
			`attachment; filename="cafe-notes.md"; filename*=UTF-8''caf%C3%A9-notes.md`,
		);
		assert.match(unicodeMd.text, /^# Café — Notes!\n\n\*\*Created:\*\* \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+00:00$/);

		const punctuation = await call(base, "POST", "/api/chats", { body: { title: "!!!" } });
		assertJsonResponse(punctuation);
		const punctuationMd = await call(base, "GET", `/api/chats/${punctuation.body.id}/markdown`);
		assert.equal(punctuationMd.status, 200);
		assert.equal(
			punctuationMd.headers.get("content-disposition"),
			`attachment; filename="session.md"; filename*=UTF-8''session.md`,
		);
	});
});

test("GET /api/chats/:id/images/:snapshotId serves a show_image snapshot and refuses unknown ids", { skip }, async () => {
	const fake = await startFakeAiServer();
	try {
		await withCaseServer(
			"chats-images",
			{
				mutate(instance) {
					fs.writeFileSync(path.join(instance.home, "picture.png"), PNG_1X1);
				},
			},
			async (server) => {
				const base = server.url;
				const imagePath = path.join(server.instance.home, "picture.png");

				const badId = await call(base, "GET", `/api/chats/${GOLDEN_TEACH}/images/not-a-hash`);
				assertJsonResponse(badId, 404);
				assert.deepEqual(badId.body, { error: "Not found" });

				const unknownHash = "0".repeat(64);
				const missing = await call(base, "GET", `/api/chats/${GOLDEN_TEACH}/images/${unknownHash}`);
				assertJsonResponse(missing, 404);
				assert.deepEqual(missing.body, { error: "Not found" });

				const unknownChat = await call(base, "GET", `/api/chats/nope/images/${unknownHash}`);
				assertJsonResponse(unknownChat, 404);
				assert.deepEqual(unknownChat.body, { error: "Not found" });

				await configureFakeProvider(base, fake);
				const created = await call(base, "POST", "/api/chats", {
					body: { title: "Image Session", kind: "practice" },
				});
				assertJsonResponse(created);
				const chatId = created.body.id;

				fake.enqueue({
					toolCalls: [{ name: "show_image", arguments: { path: imagePath, caption: "A single pixel" } }],
				});
				fake.enqueue({ chunks: FAKE_REPLY_CHUNKS });
				const sent = await call(base, "POST", "/api/chat", {
					body: { chatId, input: { type: "text", text: "Show me the picture" } },
				});
				assertJsonResponse(sent);
				assert.deepEqual(sent.body, { ok: true });

				const detail = await waitForTurnSettled(base, chatId);
				assert.equal(fake.state.chatRequests, 2);
				const result = detail.messages.find(
					(message) => message.role === "toolResult" && message.toolName === "show_image",
				);
				assert.ok(result, "expected a show_image tool result");
				assert.equal(result.isError, false);
				const details = result.details;
				assert.equal(details.path, imagePath);
				assert.equal(details.caption, "A single pixel");
				assert.equal(details.mimeType, "image/png");
				assert.equal(details.width, 1);
				assert.equal(details.height, 1);
				assert.match(details.snapshotId, /^[a-f0-9]{64}$/);
				assert.equal("imageSnapshots" in detail, false, "chat detail must not expose stored snapshots");

				const image = await call(base, "GET", `/api/chats/${chatId}/images/${details.snapshotId}`);
				assertJsonResponse(image);
				assert.equal(image.headers.get("cache-control"), "private, no-store");
				assert.deepEqual(Object.keys(image.body).sort(), ["data", "height", "mimeType", "width"]);
				assert.equal(image.body.mimeType, "image/png");
				assert.equal(image.body.width, 1);
				assert.equal(image.body.height, 1);
				const bytes = Buffer.from(image.body.data, "base64");
				assert.equal(crypto.createHash("sha256").update(bytes).digest("hex"), details.snapshotId);
				assert.deepEqual([...bytes.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

				const otherChat = await call(base, "GET", `/api/chats/${GOLDEN_TEACH}/images/${details.snapshotId}`);
				assertJsonResponse(otherChat, 404);
				assert.deepEqual(otherChat.body, { error: "Not found" });
			},
		);
	} finally {
		await fake.close();
	}
});
