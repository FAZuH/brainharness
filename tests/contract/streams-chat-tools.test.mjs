import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { waitForTurnSettled } from "./lib/chat.mjs";
import { withCaseServer } from "./lib/env.mjs";
import { configureFakeProvider, startFakeAiServer } from "./lib/fake-ai.mjs";
import { call } from "./lib/http.mjs";
import { assertJsonResponse } from "./lib/normalize.mjs";

const skip = process.env.CONTRACT_SPAWNED !== "1";

test("a chat turn's file tools read allowed files and refuse the rest", { skip }, async () => {
	const fake = await startFakeAiServer();
	try {
		await withCaseServer("chat-file-tools", {}, async (server) => {
			const base = server.url;
			await configureFakeProvider(base, fake);
			const { home } = server.instance;
			const write = (relative, text) => {
				fs.mkdirSync(path.dirname(path.join(home, relative)), { recursive: true });
				fs.writeFileSync(path.join(home, relative), text);
			};
			write("notes/tides.txt", "the moon pulls the sea\n");
			write("other/plan.txt", "outside the allowed folder\n");
			write("notes/.env", "SECRET=1\n");
			const saved = await call(base, "PUT", "/api/settings/agent", {
				body: { fileAccess: { restricted: true, folders: ["~/notes"] } },
			});
			assertJsonResponse(saved);

			const created = await call(base, "POST", "/api/chats", { body: { title: "Files" } });
			assertJsonResponse(created);
			const paths = ["notes/tides.txt", "other/plan.txt", "notes/.env"];
			fake.enqueue({ toolCalls: paths.map((file) => ({ name: "read", arguments: { path: file } })) });
			const sent = await call(base, "POST", "/api/chat", {
				body: { chatId: created.body.id, input: { type: "text", text: "Read my notes" } },
			});
			assertJsonResponse(sent);
			const detail = await waitForTurnSettled(base, created.body.id);

			const offered = (await fake.waitForChatRequest(0)).body.tools.map((tool) => tool.function.name);
			for (const name of ["read", "ls", "find", "grep", "grep_sessions"]) assert.ok(offered.includes(name), name);
			const results = detail.messages.filter((message) => message.role === "toolResult");
			assert.deepEqual(results.map((result) => result.isError), [false, true, true]);
			assert.match(results[0].content[0].text, /the moon pulls the sea/);
			assert.match(results[1].content[0].text, /outside the allowed folders/);
			assert.match(results[2].content[0].text, /protected location/);
		});
	} finally {
		await fake.close();
	}
});
