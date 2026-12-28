import assert from "node:assert/strict";
import { test } from "node:test";
import { withCaseServer } from "./lib/env.mjs";
import { getJson, request } from "./lib/http.mjs";
import { assertJsonResponse } from "./lib/normalize.mjs";

const SPAWNED = process.env.CONTRACT_SPAWNED === "1";
const skip = !SPAWNED;

function formFile(name, content, type = "text/plain") {
	const form = new FormData();
	form.append("files", new File([content], name, { type }));
	return form;
}

test("POST /api/graph/import refuses without a provider key and validates uploads", { skip }, async () => {
	await withCaseServer("import", {}, async (server) => {
		const base = server.url;
		const sourcesBefore = await getJson(base, "/api/graph/sources");
		const chatsBefore = await getJson(base, "/api/chats");

		const small = await request(`${base}/api/graph/import`, {
			method: "POST",
			body: formFile("note.txt", "hello world"),
			timeoutMs: 20_000,
		});
		assertJsonResponse(small);
		assert.deepEqual(small.body, {
			results: [
				{
					filePath: "note.txt",
					requestIndex: 0,
					outcome: "failed",
					ok: false,
					error: "No OpenRouter key is set — add one in Settings → Providers",
					code: "provider_key_missing",
					provider: "openrouter",
					slots: ["cheap"],
				},
			],
		});

		const empty = new FormData();
		empty.append("other", "x");
		const noFiles = await request(`${base}/api/graph/import`, { method: "POST", body: empty });
		assertJsonResponse(noFiles, 400);
		assert.deepEqual(noFiles.body, { results: [], error: "no files" });

		const malformed = await request(`${base}/api/graph/import`, {
			method: "POST",
			headers: { "content-type": "multipart/form-data; boundary=x" },
			body: "x",
		});
		assertJsonResponse(malformed, 400);
		assert.deepEqual(malformed.body, {
			results: [],
			error: "Could not read the upload. It may be incomplete; please select the files again.",
		});

		const badExt = await request(`${base}/api/graph/import`, {
			method: "POST",
			body: formFile("note.exe", "hello", "application/octet-stream"),
		});
		assertJsonResponse(badExt);
		assert.deepEqual(badExt.body, {
			results: [
				{
					filePath: "note.exe",
					requestIndex: 0,
					outcome: "failed",
					ok: false,
					error: "This file type isn't supported. Use text, Markdown, or PDF.",
				},
			],
		});

		const binary = await request(`${base}/api/graph/import`, {
			method: "POST",
			body: formFile("note.txt", new Uint8Array([0, 1, 2])),
		});
		assertJsonResponse(binary);
		assert.deepEqual(binary.body, {
			results: [
				{
					filePath: "note.txt",
					requestIndex: 0,
					outcome: "failed",
					ok: false,
					error: "This file isn't plain text.",
				},
			],
		});

		assert.deepEqual(await getJson(base, "/api/graph/sources"), sourcesBefore);
		assert.deepEqual(await getJson(base, "/api/chats"), chatsBefore);
	});
});
