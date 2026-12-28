import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { waitForTurnSettled } from "./lib/chat.mjs";
import { ROOT, withCaseServer } from "./lib/env.mjs";
import {
	configureFakeProvider,
	createGate,
	startFakeAiServer,
	waitForAbort,
} from "./lib/fake-ai.mjs";
import { call, getJson } from "./lib/http.mjs";
import { assertJsonResponse, assertKeys } from "./lib/normalize.mjs";

const SPAWNED = process.env.CONTRACT_SPAWNED === "1";
const skip = !SPAWNED;
const BLOOD = process.env.CONTRACT_SERVER_KIND === "blood";
const pluginSkip = skip || (BLOOD ? "plugin support is dropped on the Blood server" : false);

const GOLDEN_TEACH = "chat_mv27rrra_feff23b6";
const GOLDEN_PRACTICE = "chat_mv293wv5_10656952";
const FIRST_PROSE_ID = "msg_mv27s2zx_48e5ff75";
const WORKER_PLUGIN = "worker-fixture";

function installWorkerFixture(instance) {
	const pluginsDir = path.join(instance.dataDir, "plugins");
	fs.mkdirSync(pluginsDir, { recursive: true });
	fs.cpSync(
		path.join(ROOT, "tests", "contract", "fixtures", "worker-plugin"),
		path.join(pluginsDir, WORKER_PLUGIN, "dist"),
		{ recursive: true },
	);
	fs.writeFileSync(
		path.join(instance.dataDir, "plugins-state.json"),
		JSON.stringify({ version: 1, enabled: { [WORKER_PLUGIN]: true }, communityEnabled: true }),
	);
}

async function waitForPluginActive(base, id, timeoutMs = 15_000) {
	const deadline = Date.now() + timeoutMs;
	for (;;) {
		const catalog = await getJson(base, "/api/plugins");
		const plugin = catalog.plugins.find((entry) => entry.id === id);
		if (plugin?.status === "active" && plugin.enabled === true) return plugin;
		if (Date.now() > deadline) {
			throw new Error(`plugin ${id} did not become active within ${timeoutMs}ms`);
		}
		await new Promise((resolve) => setTimeout(resolve, 25));
	}
}

function bodyText(body) {
	return JSON.stringify(body);
}

function hasTool(body, name) {
	return Array.isArray(body.tools) && body.tools.some((tool) => tool?.function?.name === name);
}

function firstTeacherAnchor(body) {
	const match = /TEACHER \[(msg_[A-Za-z0-9_]+)\]/.exec(bodyText(body));
	return match ? match[1] : undefined;
}

async function waitForExtractionIdle(base, chatId, timeoutMs = 15_000) {
	const deadline = Date.now() + timeoutMs;
	for (;;) {
		const detail = await getJson(base, `/api/chats/${chatId}`);
		if (detail.coverage && detail.coverage.uncoveredCount === 0 && !detail.coverage.running) return detail;
		if (Date.now() > deadline) {
			throw new Error(`extraction for ${chatId} did not settle within ${timeoutMs}ms`);
		}
		await new Promise((resolve) => setTimeout(resolve, 25));
	}
}

async function waitForMessage(base, chatId, predicate, timeoutMs = 15_000) {
	const deadline = Date.now() + timeoutMs;
	for (;;) {
		const detail = await getJson(base, `/api/chats/${chatId}`);
		const found = detail.messages.find(predicate);
		if (found) return { detail, message: found };
		if (Date.now() > deadline) {
			throw new Error(`expected message did not appear in ${chatId} within ${timeoutMs}ms`);
		}
		await new Promise((resolve) => setTimeout(resolve, 25));
	}
}

async function waitForStatusEmpty(base, timeoutMs = 15_000) {
	const deadline = Date.now() + timeoutMs;
	for (;;) {
		const status = await getJson(base, "/api/graph/status");
		if (status.runs.length === 0) return status;
		if (Date.now() > deadline) {
			throw new Error(`graph status did not drain within ${timeoutMs}ms`);
		}
		await new Promise((resolve) => setTimeout(resolve, 25));
	}
}

test("POST /api/graph/coverage/extract validates input and refuses unready stages without side effects", { skip }, async () => {
	await withCaseServer("extract-refusals", {}, async (server) => {
		const base = server.url;
		const graphBefore = await getJson(base, "/api/graph");
		const chatBefore = await getJson(base, `/api/chats/${GOLDEN_TEACH}`);

		const malformed = await call(base, "POST", "/api/graph/coverage/extract", {
			body: "{bad",
			raw: true,
			headers: { "content-type": "application/json" },
		});
		assertJsonResponse(malformed, 400);
		assert.deepEqual(malformed.body, { error: "Invalid JSON body" });

		for (const body of [[], {}, { chatId: "" }, { chatId: 7 }]) {
			const invalid = await call(base, "POST", "/api/graph/coverage/extract", { body });
			assertJsonResponse(invalid, 400);
			assert.deepEqual(invalid.body, { error: "Body must be {chatId: string}" });
		}

		const unknown = await call(base, "POST", "/api/graph/coverage/extract", { body: { chatId: "nope" } });
		assertJsonResponse(unknown, 404);
		assert.deepEqual(unknown.body, { error: "Unknown chat" });

		const practice = await call(base, "POST", "/api/graph/coverage/extract", { body: { chatId: GOLDEN_PRACTICE } });
		assertJsonResponse(practice, 400);
		assert.deepEqual(practice.body, { error: "Practice sessions do not extract into the knowledge graph." });

		const unready = await call(base, "POST", "/api/graph/coverage/extract", { body: { chatId: GOLDEN_TEACH } });
		assertJsonResponse(unready, 503);
		assert.equal(unready.body.code, "provider_key_missing");
		assert.equal(unready.body.provider, "openrouter");
		assert.deepEqual(unready.body.slots, ["cheap"]);
		assert.match(unready.body.error, /OpenRouter/);

		const graphAfter = await getJson(base, "/api/graph");
		assert.deepEqual(graphAfter.nodes, graphBefore.nodes);
		assert.deepEqual(graphAfter.chains, graphBefore.chains);
		const chatAfter = await getJson(base, `/api/chats/${GOLDEN_TEACH}`);
		assert.deepEqual(chatAfter.coverage, chatBefore.coverage);
		assert.equal(chatAfter.coverage.uncoveredCount > 0, true);
		assert.equal(chatAfter.coverage.running, false);
	});
});

test("POST /api/graph/coverage/extract runs extractor then auditor and merges anchored findings", { skip }, async () => {
	const fake = await startFakeAiServer();
	try {
		await withCaseServer("extract-success", {}, async (server) => {
			const base = server.url;
			await configureFakeProvider(base, fake);
			const graphSettings = await call(base, "PUT", "/api/settings/graph", {
				body: { enabled: true, extractionChunkTokens: 10000 },
			});
			assertJsonResponse(graphSettings);

			const chatBefore = await getJson(base, `/api/chats/${GOLDEN_TEACH}`);
			assert.equal(chatBefore.coverage.uncoveredCount > 0, true);
			const graphBefore = await getJson(base, "/api/graph");
			const costsBefore = await getJson(base, "/api/graph/costs");

			fake.enqueue({
				match: (body) => hasTool(body, "submit_findings"),
				toolCalls: [
					{
						name: "submit_findings",
						arguments: (body) => ({
							propositions: [
								{
									id: "p1",
									name: "Contract proposition",
									statement: "Contract extraction statement.",
									messageId: firstTeacherAnchor(body),
								},
							],
							chains: [],
						}),
					},
				],
			});
			fake.enqueue({
				match: (body) => hasTool(body, "submit_review"),
				toolCalls: [{ name: "submit_review", arguments: { links: [] } }],
			});

			const started = await call(base, "POST", "/api/graph/coverage/extract", { body: { chatId: GOLDEN_TEACH } });
			assertJsonResponse(started, 202);
			assert.deepEqual(started.body, { started: true });

			const detail = await waitForExtractionIdle(base, GOLDEN_TEACH);
			await waitForStatusEmpty(base);
			assert.equal(detail.coverage.uncoveredCount, 0);
			assert.equal(detail.coverage.running, false);
			assert.equal(detail.coverage.coveredCount, chatBefore.coverage.uncoveredCount);
			assert.equal(detail.coverage.uncoveredTokens, 0);
			assert.equal(typeof detail.coverage.lastFoldedAt, "string");

			assert.equal(fake.state.chatRequests, 2);
			const extractorRequest = fake.state.requests[0];
			const auditorRequest = fake.state.requests[1];
			assert.equal(hasTool(extractorRequest.body, "submit_findings"), true);
			assert.equal(hasTool(auditorRequest.body, "submit_review"), true);
			assert.ok(bodyText(extractorRequest.body).includes(`TEACHER [${FIRST_PROSE_ID}]`));
			assert.ok(bodyText(auditorRequest.body).includes("Contract extraction statement."));

			const graph = await getJson(base, "/api/graph");
			const created = graph.propositions.filter((node) => node.statement === "Contract extraction statement.");
			assert.equal(created.length, 1);
			const node = created[0];
			assert.equal(node.name, "Contract proposition");
			assert.deepEqual(node.aliases, []);
			assert.deepEqual(node.provenance, [{ chatId: GOLDEN_TEACH, messageId: FIRST_PROSE_ID }]);
			assert.equal(graph.nodes.length, graphBefore.nodes.length + 1);
			assert.equal(graph.sessions[GOLDEN_TEACH], chatBefore.title);
			assert.ok(graph.nodeSessions[node.id].includes(GOLDEN_TEACH));

			const costs = await getJson(base, "/api/graph/costs");
			assert.equal(costs.runs.length, costsBefore.runs.length + 1);
			const run = costs.runs.find((entry) => entry.title === chatBefore.title);
			assert.ok(run, "expected the extraction run in the cost summary");
			assert.equal(run.kind, "extraction");
			assert.deepEqual(run.merged, { nodes: 1, chains: 0 });

			const again = await call(base, "POST", "/api/graph/coverage/extract", { body: { chatId: GOLDEN_TEACH } });
			assertJsonResponse(again, 200);
			assert.deepEqual(again.body, { started: false });
			assert.equal(fake.state.chatRequests, 2);
		});
	} finally {
		await fake.close();
	}
});

test("POST /api/graph/coverage/extract refuses a concurrent run and abort leaves coverage uncovered", { skip }, async () => {
	const fake = await startFakeAiServer();
	try {
		await withCaseServer("extract-abort", {}, async (server) => {
			const base = server.url;
			await configureFakeProvider(base, fake);
			const graphSettings = await call(base, "PUT", "/api/settings/graph", {
				body: { enabled: true, extractionChunkTokens: 10000 },
			});
			assertJsonResponse(graphSettings);
			const graphBefore = await getJson(base, "/api/graph");
			const chatBefore = await getJson(base, `/api/chats/${GOLDEN_TEACH}`);

			const gate = createGate();
			fake.enqueue({
				match: (body) => hasTool(body, "submit_findings"),
				gate,
				gateAfter: 0,
				toolCalls: [
					{
						name: "submit_findings",
						arguments: (body) => ({
							propositions: [
								{
									id: "p1",
									name: "Aborted proposition",
									statement: "Should never merge.",
									messageId: firstTeacherAnchor(body),
								},
							],
							chains: [],
						}),
					},
				],
			});

			const started = await call(base, "POST", "/api/graph/coverage/extract", { body: { chatId: GOLDEN_TEACH } });
			assertJsonResponse(started, 202);
			assert.deepEqual(started.body, { started: true });

			const request = await fake.waitForChatRequest(0);
			const status = await getJson(base, "/api/graph/status");
			assert.equal(status.runs.length, 1);
			assertKeys(status.runs[0], ["id", "chatId", "title", "phase", "startedAt", "usage"]);
			assert.equal(status.runs[0].id, GOLDEN_TEACH);
			assert.equal(status.runs[0].chatId, GOLDEN_TEACH);
			assert.equal(status.runs[0].title, chatBefore.title);
			assert.equal(status.runs[0].phase, "extracting");

			const busy = await call(base, "POST", "/api/graph/coverage/extract", { body: { chatId: GOLDEN_TEACH } });
			assertJsonResponse(busy, 409);
			assert.deepEqual(busy.body, { error: "An extraction run is already in flight for this session" });

			const aborted = await call(base, "POST", "/api/activity/abort", {
				body: { kind: "extraction", id: GOLDEN_TEACH },
			});
			assertJsonResponse(aborted);
			assert.deepEqual(aborted.body, { ok: true });
			await waitForAbort(request);
			await waitForStatusEmpty(base);

			const detail = await getJson(base, `/api/chats/${GOLDEN_TEACH}`);
			assert.equal(detail.coverage.running, false);
			assert.equal(detail.coverage.uncoveredCount, chatBefore.coverage.uncoveredCount);
			assert.equal(detail.coverage.coveredCount, chatBefore.coverage.coveredCount);
			assert.equal(detail.coverage.lastFoldedAt, chatBefore.coverage.lastFoldedAt);
			const graphAfter = await getJson(base, "/api/graph");
			assert.deepEqual(graphAfter.nodes, graphBefore.nodes);
			assert.deepEqual(graphAfter.chains, graphBefore.chains);
			assert.equal(fake.state.chatRequests, 1);

			const idempotent = await call(base, "POST", "/api/activity/abort", {
				body: { kind: "extraction", id: GOLDEN_TEACH },
			});
			assertJsonResponse(idempotent);
			assert.deepEqual(idempotent.body, { ok: true });
		});
	} finally {
		await fake.close();
	}
});

test("POST /api/graph/import runs the notes pipeline and records the source", { skip }, async () => {
	const fake = await startFakeAiServer();
	try {
		await withCaseServer("graph-import-notes", {}, async (server) => {
			const base = server.url;
			await configureFakeProvider(base, fake);
			const graphSettings = await call(base, "PUT", "/api/settings/graph", {
				body: { enabled: true, extractionChunkTokens: 10000 },
			});
			assertJsonResponse(graphSettings);
			const graphBefore = await getJson(base, "/api/graph");
			const costsBefore = await getJson(base, "/api/graph/costs");

			fake.enqueue({
				match: (body) => hasTool(body, "submit_findings"),
				toolCalls: [
					{
						name: "submit_findings",
						arguments: {
							propositions: [
								{
									id: "p1",
									name: "Notes proposition",
									statement: "Notes extraction statement.",
								},
							],
							chains: [],
						},
					},
				],
			});
			fake.enqueue({
				match: (body) => hasTool(body, "submit_review"),
				toolCalls: [{ name: "submit_review", arguments: { links: [] } }],
			});

			const form = new FormData();
			form.append("files", new File(["Contract notes body.\n"], "notes.md", { type: "text/markdown" }));
			const imported = await call(base, "POST", "/api/graph/import", { body: form, raw: true });
			assertJsonResponse(imported);
			assert.deepEqual(imported.body, {
				results: [
					{
						filePath: "notes.md",
						requestIndex: 0,
						outcome: "completed",
						ok: true,
						stats: { nodes: 1, chains: 0 },
					},
				],
			});
			assert.equal(fake.state.chatRequests, 2);
			const extractorRequest = fake.state.requests[0];
			assert.equal(hasTool(extractorRequest.body, "submit_findings"), true);
			assert.ok(bodyText(extractorRequest.body).includes("SOURCE (the author's personal notes): notes.md"));
			assert.ok(bodyText(extractorRequest.body).includes("Contract notes body."));
			assert.equal(hasTool(fake.state.requests[1].body, "submit_review"), true);

			const graph = await getJson(base, "/api/graph");
			const created = graph.propositions.filter((node) => node.statement === "Notes extraction statement.");
			assert.equal(created.length, 1);
			const node = created[0];
			assert.equal(node.name, "Notes proposition");
			assert.equal(node.provenance.length, 1);
			assert.equal(node.provenance[0].messageId, "");
			const sourceId = node.provenance[0].chatId;
			assert.match(sourceId, /^src_[0-9a-f]{12}$/);
			assert.equal(graph.fileSources[sourceId], "notes.md");
			assert.equal(graph.nodes.length, graphBefore.nodes.length + 1);

			const sources = await getJson(base, "/api/graph/sources");
			const entry = sources.sources.find((source) => source.id === sourceId);
			assert.ok(entry, "expected the imported source in the source directory");
			assert.equal(entry.kind, "notes");
			assert.equal(entry.filePath, "notes.md");
			assert.equal(entry.label, "notes");

			const costs = await getJson(base, "/api/graph/costs");
			assert.equal(costs.runs.length, costsBefore.runs.length + 1);
			const run = costs.runs.find((entry) => entry.title === "notes.md");
			assert.ok(run, "expected the notes import run in the cost summary");
			assert.deepEqual(run.merged, { nodes: 1, chains: 0 });
		});
	} finally {
		await fake.close();
	}
});

test("GET /api/jobs validates chatId and POST /api/activity/abort covers job and plugin-worker kinds", { skip }, async () => {
	const fake = await startFakeAiServer();
	try {
		await withCaseServer("jobs-abort", {}, async (server) => {
			const base = server.url;
			await configureFakeProvider(base, fake);

			const missing = await call(base, "GET", "/api/jobs");
			assert.equal(missing.status, 400);
			assert.equal(missing.text, "");

			const invalid = await call(base, "GET", "/api/jobs?chatId=bad%20id");
			assertJsonResponse(invalid, 400);
			assert.deepEqual(invalid.body, { error: "Invalid chatId" });

			const created = await call(base, "POST", "/api/chats", { body: { title: "Job Chat" } });
			assertJsonResponse(created);
			const chatId = created.body.id;

			const empty = await getJson(base, `/api/jobs?chatId=${chatId}`);
			assert.deepEqual(empty, { jobs: [], turnInFlight: false });

			const badBody = await call(base, "POST", "/api/activity/abort", { body: { kind: "bogus", id: "x" } });
			assertJsonResponse(badBody, 400);
			if (BLOOD) assert.match(badBody.body.error, /^Body must be /);
			else assert.equal(badBody.body.error, 'Body must be {kind: "job"|"plugin-worker"|"extraction"|"turn", id: string}');
			const badId = await call(base, "POST", "/api/activity/abort", { body: { kind: "job", id: "bad id" } });
			assertJsonResponse(badId, 400);
			assert.deepEqual(badId.body, { error: "Invalid id" });

			const missingJob = await call(base, "POST", "/api/activity/abort", { body: { kind: "job", id: "job_missing" } });
			assertJsonResponse(missingJob, 404);
			assert.deepEqual(missingJob.body, { ok: false, reason: "not_found" });

			const jobGate = createGate();
			fake.enqueue({
				toolCalls: [{ name: "research", arguments: { question: "What is contract testing?" } }],
			});
			fake.enqueue({
				match: (body) => bodyText(body).includes("research specialist"),
				gate: jobGate,
				gateAfter: 0,
				chunks: ["Research brief."],
			});
			fake.enqueue({
				match: (body) =>
					!bodyText(body).includes("research specialist") && !bodyText(body).includes("Research aborted"),
				chunks: ["Dispatched."],
			});

			const sent = await call(base, "POST", "/api/chat", {
				body: { chatId, input: { type: "text", text: "Research something" } },
			});
			assertJsonResponse(sent);
			assert.deepEqual(sent.body, { ok: true });

			const jobRequest = await fake.waitForRequest((record) => bodyText(record.body).includes("research specialist"));
			await waitForTurnSettled(base, chatId);

			const listed = await getJson(base, `/api/jobs?chatId=${chatId}`);
			assert.equal(listed.turnInFlight, false);
			assert.equal(listed.jobs.length, 1);
			const job = listed.jobs[0];
			assert.equal(job.kind, "research");
			assert.equal(job.chatId, chatId);
			assert.equal(job.status, "running");
			assert.deepEqual(job.input, { question: "What is contract testing?" });
			assert.equal(job.delivery, undefined);

			fake.enqueue({
				match: (body) => bodyText(body).includes("Research aborted"),
				chunks: ["Understood."],
			});
			const aborted = await call(base, "POST", "/api/activity/abort", { body: { kind: "job", id: job.id } });
			assertJsonResponse(aborted);
			assert.deepEqual(aborted.body, { ok: true });
			await waitForAbort(jobRequest);

			const afterAbort = await getJson(base, `/api/jobs?chatId=${chatId}`);
			const abortedJob = afterAbort.jobs.find((entry) => entry.id === job.id);
			assert.equal(abortedJob.status, "error");
			assert.equal(abortedJob.error, "Aborted by learner");
			assert.equal(abortedJob.activity, "aborted");
			assert.equal(abortedJob.delivery.kind, "abort");

			const again = await call(base, "POST", "/api/activity/abort", { body: { kind: "job", id: job.id } });
			assertJsonResponse(again, 409);
			assert.deepEqual(again.body, { ok: false, reason: "not_running" });

			const { message: marker } = await waitForMessage(base, chatId, (message) => message.id === `steer_${job.id}`);
			assert.equal(marker.customType, "subagent-abort");
			await waitForTurnSettled(base, chatId);
			const delivered = await getJson(base, `/api/jobs?chatId=${chatId}`);
			assert.equal(delivered.jobs.find((entry) => entry.id === job.id).delivery.status, "delivered");
		});
	} finally {
		await fake.close();
	}
});

test("POST /api/activity/abort cancels a live plugin worker task", { skip: pluginSkip }, async () => {
	const fake = await startFakeAiServer();
	try {
		await withCaseServer("plugin-worker-abort", { mutate: installWorkerFixture }, async (server) => {
			const base = server.url;
			await configureFakeProvider(base, fake);
			await waitForPluginActive(base, WORKER_PLUGIN);

			const missingWorker = await call(base, "POST", "/api/activity/abort", {
				body: { kind: "plugin-worker", id: "kinds-fixture:task-1" },
			});
			assertJsonResponse(missingWorker, 404);
			assert.deepEqual(missingWorker.body, { ok: false, reason: "not_found" });

			const gate = createGate();
			fake.enqueue({ gate, gateAfter: 0, chunks: ["Worker reply."] });

			const started = await call(base, "POST", `/api/plugins/${WORKER_PLUGIN}/call`, {
				body: { operation: "start", input: { requestId: "req-1" } },
			});
			assertJsonResponse(started);
			const taskId = started.body.result.id;
			assert.equal(typeof taskId, "string");
			assert.equal(started.body.result.status, "queued");

			const workerRequest = await fake.waitForChatRequest(0);
			assert.ok(bodyText(workerRequest.body).includes("Worker fixture prompt"));
			assert.ok(bodyText(workerRequest.body).includes("You are a worker fixture."));

			const aborted = await call(base, "POST", "/api/activity/abort", {
				body: { kind: "plugin-worker", id: `${WORKER_PLUGIN}:${taskId}` },
			});
			assertJsonResponse(aborted);
			assert.deepEqual(aborted.body, { ok: true });
			await waitForAbort(workerRequest);

			const task = await call(base, "POST", `/api/plugins/${WORKER_PLUGIN}/call`, {
				body: { operation: "get", input: { id: taskId } },
			});
			assertJsonResponse(task);
			assert.equal(task.body.result.status, "cancelled");
			assert.equal(task.body.result.error.code, "cancelled");

			const again = await call(base, "POST", "/api/activity/abort", {
				body: { kind: "plugin-worker", id: `${WORKER_PLUGIN}:${taskId}` },
			});
			assertJsonResponse(again, 404);
			assert.deepEqual(again.body, { ok: false, reason: "not_found" });
		});
	} finally {
		await fake.close();
	}
});
