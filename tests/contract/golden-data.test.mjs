import assert from "node:assert/strict";
import { test } from "node:test";
import { baseUrl, request } from "./lib/http.mjs";
import { assertContentType, assertJsonResponse, assertKeys } from "./lib/normalize.mjs";

const BASE = baseUrl();

function get(pathname, init) {
	return request(`${BASE}${pathname}`, init);
}

test("GET /api/chats/:id/markdown exports the golden chats", async () => {
	const teach = await get("/api/chats/chat_mv27rrra_feff23b6/markdown");
	assert.equal(teach.status, 200);
	assertContentType(teach, "text/markdown");
	assert.equal(
		teach.headers.get("content-disposition"),
		'attachment; filename="test-session-no-probing-or-teaching-required-follow-my-order.md"; filename*=UTF-8\'\'test-session-no-probing-or-teaching-required-follow-my-order.md',
	);
	assert.ok(teach.text.startsWith("# test session, no probing or teaching required. follow my orders:…\n"));
	assert.match(teach.text, /\*\*Created:\*\* 2026-10-10T09:50:47\+00:00/);
	assert.match(teach.text, /### Learner · 2026-10-10T09:50:48\+00:00/);

	const practice = await get("/api/chats/chat_mv293wv5_10656952/markdown");
	assert.equal(practice.status, 200);
	assertContentType(practice, "text/markdown");
	assert.equal(
		practice.headers.get("content-disposition"),
		'attachment; filename="test-session-ask-a-few-questions.md"; filename*=UTF-8\'\'test-session-ask-a-few-questions.md',
	);
	assert.ok(practice.text.startsWith("# test session. ask a few questions\n"));
	assert.match(practice.text, /### Problem · 2026-10-10T10:28:24\+00:00/);

	const missing = await get("/api/chats/does-not-exist/markdown");
	assertJsonResponse(missing, 404);
	assert.deepEqual(missing.body, { error: "Unknown chat" });
});

test("GET /api/graph/status returns no in-flight runs on golden data", async () => {
	const response = await get("/api/graph/status");
	assertJsonResponse(response);
	assert.deepEqual(response.body, { runs: [] });
});

test("GET /api/jobs returns the remaining golden jobs", async () => {
	const demo = await get("/api/jobs?chatId=chat_munfo08r_8172fd8a");
	assertJsonResponse(demo);
	assert.equal(demo.body.turnInFlight, false);
	assert.equal(demo.body.jobs.length, 1);
	const demoJob = demo.body.jobs[0];
	assertKeys(demoJob, [
		"id",
		"kind",
		"chatId",
		"toolCallId",
		"status",
		"activity",
		"createdAt",
		"updatedAt",
		"result",
		"usage",
	]);
	assert.equal(demoJob.id, "job_murepie2_9d791321");
	assert.equal(demoJob.kind, "demo");
	assert.equal(demoJob.status, "done");
	assert.equal(demoJob.activity, "delivered");
	assertKeys(demoJob.result, ["html", "notes", "tested", "title"]);
	assert.equal(demoJob.result.title, "BKT belief tracker");
	assertKeys(demoJob.usage, [
		"model",
		"inputTokens",
		"outputTokens",
		"cacheReadTokens",
		"cacheWriteTokens",
		"reasoningTokens",
		"steps",
		"lastStep",
	]);
	assert.equal(demoJob.usage.model, "openrouter:deepseek/deepseek-v4.1-flash");
	assert.equal(demoJob.usage.steps, 5);

	const research = await get("/api/jobs?chatId=chat_mux5xn73_b1ccd21e");
	assertJsonResponse(research);
	assert.equal(research.body.turnInFlight, false);
	assert.equal(research.body.jobs.length, 1);
	const researchJob = research.body.jobs[0];
	assertKeys(researchJob, [
		"id",
		"kind",
		"chatId",
		"toolCallId",
		"status",
		"activity",
		"createdAt",
		"updatedAt",
		"result",
	]);
	assert.equal(researchJob.id, "job_mux5xn7v_b49f3458");
	assert.equal(researchJob.kind, "research");
	assert.equal(researchJob.status, "done");
	assert.equal(researchJob.activity, "delivered");
	assertKeys(researchJob.result, ["brief", "sources"]);
});

test("GET /api/chats/:id/side-chats returns empty threads for golden chats", async () => {
	const response = await get("/api/chats/chat_mv27rrra_feff23b6/side-chats");
	assertJsonResponse(response);
	assert.deepEqual(response.body, { threads: [], answering: {} });

	const missing = await get("/api/chats/does-not-exist/side-chats");
	assertJsonResponse(missing, 404);
	assert.deepEqual(missing.body, { error: "Unknown chat" });
});

test("GET /api/chats/:id/images/:snapshotId returns 404 for golden chats", async () => {
	const missing = await get(`/api/chats/chat_mv27rrra_feff23b6/images/${"a".repeat(64)}`);
	assertJsonResponse(missing, 404);
	assert.deepEqual(missing.body, { error: "Not found" });

	const invalid = await get("/api/chats/chat_mv27rrra_feff23b6/images/not-a-snapshot");
	assertJsonResponse(invalid, 404);
	assert.deepEqual(invalid.body, { error: "Not found" });
});
