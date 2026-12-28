import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { baseUrl, request } from "./lib/http.mjs";
import { assertClose, assertJsonResponse, assertKeys, normalizeEtag } from "./lib/normalize.mjs";

const BASE = baseUrl();
const GOLDEN = path.resolve(import.meta.dirname, "..", "fixtures", "golden-data");
const goldenSettings = JSON.parse(fs.readFileSync(path.join(GOLDEN, "settings.json"), "utf8"));
const goldenRenderSettings = JSON.parse(fs.readFileSync(path.join(GOLDEN, "graph", "render-settings.json"), "utf8"));

const THEME_COLOR_KEYS = [
	"background",
	"surface",
	"border",
	"text",
	"textMuted",
	"accent",
	"bold",
	"italic",
	"code",
	"error",
	"success",
	"warning",
];

const MODEL_DISPLAY = {
	model: { provider: "openrouter", id: "deepseek/deepseek-v4.1-flash" },
	thinkingLevel: "low",
	levels: ["off", "low", "high", "max"],
};

function get(pathname, init) {
	return request(`${BASE}${pathname}`, init);
}

test("GET /api/boot returns the boot seed", async () => {
	const response = await get("/api/boot");
	assertJsonResponse(response);
	assert.equal(response.headers.get("cache-control"), "no-store");
	assertKeys(response.body, ["theme", "vars", "configured", "graphRendering", "modelDisplay"]);
	assertKeys(response.body.theme, ["id", "name", "mode", "builtin", "colors"]);
	assert.equal(response.body.theme.id, "default");
	assert.equal(response.body.theme.name, "Default");
	assert.equal(response.body.theme.mode, "dark");
	assert.equal(response.body.theme.builtin, true);
	assertKeys(response.body.theme.colors, THEME_COLOR_KEYS);
	assert.equal(response.body.theme.colors.background, "#141414");
	assert.equal(response.body.vars["--background"], "#141414");
	assert.equal(response.body.vars["--foreground"], "#e6e6e6");
	assert.equal(Object.keys(response.body.vars).length, 26);
	assert.equal(response.body.configured, true);
	assert.equal(response.body.graphRendering, true);
	assert.deepEqual(response.body.modelDisplay, MODEL_DISPLAY);
});

test("GET /api/settings returns the golden settings record", async () => {
	const response = await get("/api/settings");
	assertJsonResponse(response);
	assert.equal(response.headers.get("cache-control"), "no-store");
	assertKeys(response.body, ["settings", "dictationEngine"]);
	assert.deepEqual(response.body.settings, goldenSettings);
	assert.equal(response.body.dictationEngine, null);
});

test("GET /api/themes lists the builtin themes", async () => {
	const response = await get("/api/themes");
	assertJsonResponse(response);
	assertKeys(response.body, ["themes"]);
	assert.deepEqual(
		response.body.themes.map((theme) => theme.id),
		[
			"default",
			"catppuccin-latte",
			"catppuccin-frappe",
			"catppuccin-macchiato",
			"catppuccin-mocha",
			"rose-pine",
			"rose-pine-dawn",
			"gruvbox-dark",
			"ivory",
			"pastel",
			"nvchad-onedark",
		],
	);
	for (const theme of response.body.themes) {
		assertKeys(theme, ["id", "name", "mode", "builtin", "colors"]);
		assert.equal(theme.builtin, true);
		assert.ok(theme.mode === "dark" || theme.mode === "light");
		assertKeys(theme.colors, THEME_COLOR_KEYS);
	}
});

test("GET /api/chats lists the golden chats", async () => {
	const response = await get("/api/chats");
	assertJsonResponse(response);
	assertKeys(response.body, ["chats"]);
	assert.deepEqual(
		response.body.chats.map((chat) => chat.id),
		["chat_mv293wv5_10656952", "chat_mv27rrra_feff23b6"],
	);
	const [practice, teach] = response.body.chats;
	for (const chat of response.body.chats) {
		assertKeys(chat, [
			"id",
			"title",
			"createdAt",
			"updatedAt",
			"kind",
			"settings",
			"messageCount",
			"phase",
			"pendingQuestion",
			"pendingProblem",
			"busy",
			"compacting",
		]);
		assert.equal(chat.settings.model.provider, "openrouter");
		assert.equal(chat.busy, false);
		assert.equal(chat.compacting, false);
		assert.equal(chat.pendingQuestion, false);
		assert.equal(chat.pendingProblem, false);
	}
	assert.equal(practice.kind, "practice");
	assert.equal(practice.phase, "probe");
	assert.equal(practice.messageCount, 18);
	assert.equal(teach.kind, "teach");
	assert.equal(teach.phase, "teach");
	assert.equal(teach.messageCount, 95);
});

test("GET /api/chats/:id returns the teach chat view", async () => {
	const response = await get("/api/chats/chat_mv27rrra_feff23b6");
	assertJsonResponse(response);
	assertKeys(response.body, [
		"id",
		"title",
		"createdAt",
		"updatedAt",
		"messages",
		"settings",
		"turns",
		"tree",
		"pricing",
		"turnInFlight",
		"compacting",
		"coverage",
		"hasRecord",
		"pluginRecordBoundPractice",
		"jobs",
		"modelDisplay",
	]);
	assert.equal(response.body.id, "chat_mv27rrra_feff23b6");
	assert.equal(response.body.messages.length, 95);
	assert.equal(response.body.turns.length, 25);
	assert.equal(response.body.turnInFlight, false);
	assert.equal(response.body.compacting, false);
	assert.equal(response.body.hasRecord, true);
	assert.equal(response.body.pluginRecordBoundPractice, false);
	assert.deepEqual(
		response.body.jobs.map((job) => job.id),
		["job_mv28tfii_2a54290a", "job_mv28p0fs_0a16b76e", "job_mv282vv0_e7b89c9b"],
	);
	assertKeys(response.body.coverage, [
		"totalMessages",
		"coveredCount",
		"uncoveredCount",
		"coveredTokens",
		"uncoveredTokens",
		"running",
		"lastFoldedAt",
		"lastError",
	]);
	assert.equal(response.body.coverage.totalMessages, 95);
	assert.equal(response.body.coverage.coveredCount, 0);
	assert.equal(response.body.coverage.uncoveredCount, 32);
	assert.equal(response.body.coverage.coveredTokens, 0);
	assert.equal(response.body.coverage.uncoveredTokens, 6257);
	assert.equal(response.body.coverage.running, false);
	assert.equal(response.body.coverage.lastFoldedAt, null);
	assert.equal(response.body.coverage.lastError, null);
	assertKeys(response.body.pricing, ["cost", "unpriced", "turnCosts"]);
	assertClose(response.body.pricing.cost, 0.049506082);
	assert.equal(response.body.pricing.unpriced, 0);
	assert.equal(Object.keys(response.body.pricing.turnCosts).length, 25);
	assert.deepEqual(response.body.modelDisplay, MODEL_DISPLAY);
	assert.equal("sessionKindBinding" in response.body, false);
	assert.equal("imageSnapshots" in response.body, false);
	assert.equal("antigravityResume" in response.body, false);
	assert.equal("sideChats" in response.body, false);
});

test("GET /api/chats/:id returns the practice chat view", async () => {
	const response = await get("/api/chats/chat_mv293wv5_10656952");
	assertJsonResponse(response);
	assertKeys(response.body, [
		"id",
		"title",
		"createdAt",
		"updatedAt",
		"messages",
		"kind",
		"settings",
		"turns",
		"pricing",
		"turnInFlight",
		"compacting",
		"coverage",
		"hasRecord",
		"pluginRecordBoundPractice",
		"jobs",
		"modelDisplay",
	]);
	assert.equal(response.body.kind, "practice");
	assert.equal(response.body.messages.length, 18);
	assert.equal(response.body.turns.length, 5);
	assert.equal(response.body.hasRecord, false);
	assert.equal(response.body.jobs.length, 0);
});

test("GET /api/chats/:id?view=stats returns turns and pricing", async () => {
	const response = await get("/api/chats/chat_mv27rrra_feff23b6?view=stats");
	assertJsonResponse(response);
	assertKeys(response.body, ["turns", "pricing"]);
	assert.equal(response.body.turns.length, 25);
	assertClose(response.body.pricing.cost, 0.049506082);
});

test("GET /api/chats/:id returns 404 for an unknown chat", async () => {
	const response = await get("/api/chats/does-not-exist");
	assertJsonResponse(response, 404);
	assert.deepEqual(response.body, { error: "Not found" });
});

test("GET /api/graph returns the golden graph snapshot", async () => {
	const response = await get("/api/graph");
	assertJsonResponse(response);
	assertKeys(response.body, [
		"nodes",
		"propositions",
		"edges",
		"logicalEdges",
		"impLinks",
		"chains",
		"sessions",
		"fileSources",
		"nodeSessions",
		"clusters",
		"positions",
	]);
	assert.equal(response.body.nodes.length, 371);
	assert.equal(response.body.propositions.length, 278);
	assert.equal(response.body.edges.length, 379);
	assert.equal(response.body.logicalEdges.length, 286);
	assert.equal(response.body.impLinks.length, 93);
	assert.equal(response.body.chains.length, 173);
	assert.deepEqual(response.body.sessions, {});
	assert.deepEqual(response.body.fileSources, {
		src_d29e7ef2599a: "learn database.md",
		src_c4f225a782f1: "learn computer.md",
		src_145793466a55: "learning software architecture.md",
		src_31827b85d75f: "learning libertarianism.md",
	});
	assert.equal(Object.keys(response.body.nodeSessions).length, 200);
	assert.equal(response.body.clusters.length, 9);
	assert.equal(Object.keys(response.body.positions).length, 371);
	const node = response.body.nodes.find((entry) => entry.id === "n_465398b5356a");
	assert.ok(node);
	assert.equal(node.name, "Relational model (Information Principle)");
	assertKeys(node, ["id", "name", "statement", "aliases", "createdAt", "provenance"]);
	assertKeys(response.body.chains[0], ["id", "premises", "conclusion", "createdAt", "provenance"]);
	assertKeys(response.body.clusters[0], ["id", "label", "members"]);
});

test("GET /api/graph/costs folds the golden usage", async () => {
	const response = await get("/api/graph/costs");
	assertJsonResponse(response);
	assertKeys(response.body, ["totalDollars", "unpricedRuns", "stages", "runs"]);
	assertClose(response.body.totalDollars, 0.0718194);
	assert.equal(response.body.unpricedRuns, 0);
	assertKeys(response.body.stages, ["extraction", "audit"]);
	assert.equal(response.body.stages.extraction.runs, 8);
	assert.equal(response.body.stages.audit.runs, 8);
	assert.equal(response.body.stages.extraction.unpricedRuns, 0);
	assert.equal(response.body.stages.audit.unpricedRuns, 0);
	assert.equal(response.body.runs.length, 8);
	assertKeys(response.body.runs[0], [
		"startedAt",
		"at",
		"durationMs",
		"kind",
		"title",
		"dollars",
		"tokens",
		"merged",
	]);
	assert.equal(response.body.runs[0].kind, "extraction");
	assert.equal(response.body.runs[0].title, "learning libertarianism.md");
});

test("GET /api/graph/render-settings returns the golden render settings", async () => {
	const response = await get("/api/graph/render-settings");
	assertJsonResponse(response);
	assert.deepEqual(response.body, goldenRenderSettings);
});

test("GET /api/graph/sources returns the golden source directory", async () => {
	const response = await get("/api/graph/sources");
	assertJsonResponse(response);
	assertKeys(response.body, ["organization", "sources"]);
	assert.deepEqual(response.body.organization, { version: 1, folders: [], placements: {} });
	assert.deepEqual(
		response.body.sources.map((source) => `${source.kind}:${source.id}`),
		[
			"chat:chat_mv293wv5_10656952",
			"chat:chat_mv27rrra_feff23b6",
			"notes:src_d29e7ef2599a",
			"notes:src_c4f225a782f1",
			"notes:src_145793466a55",
			"notes:src_31827b85d75f",
			"missing:chat_muvot9vr_d0a5dd8f",
			"missing:chat_munfo08r_8172fd8a",
			"missing:chat_mur9v4qb_fb4c99e5",
			"missing:chat_musxkzk4_b84ec3f5",
			"missing:chat_mv19m6xe_1481b07e",
		],
	);
	const practice = response.body.sources[0];
	assertKeys(practice, ["id", "kind", "chatKind", "label", "createdAt"]);
	assert.equal(practice.chatKind, "practice");
	assert.equal(practice.label, "test session. ask a few questions");
	const notes = response.body.sources[2];
	assertKeys(notes, ["id", "kind", "label", "filePath", "createdAt"]);
	assert.equal(notes.filePath, "learn database.md");
	const missing = response.body.sources[6];
	assert.deepEqual(missing, { id: "chat_muvot9vr_d0a5dd8f", kind: "missing", label: null, createdAt: null });
});

test("GET /api/jobs returns the golden jobs for a chat", async () => {
	const response = await get("/api/jobs?chatId=chat_mv27rrra_feff23b6");
	assertJsonResponse(response);
	assertKeys(response.body, ["jobs", "turnInFlight"]);
	assert.equal(response.body.turnInFlight, false);
	assert.deepEqual(
		response.body.jobs.map((job) => `${job.id}:${job.kind}:${job.status}:${job.activity}`),
		[
			"job_mv28tfii_2a54290a:pdf:error:failed",
			"job_mv28p0fs_0a16b76e:visual:done:delivered",
			"job_mv282vv0_e7b89c9b:research:error:aborted",
		],
	);
	assertKeys(response.body.jobs[0], [
		"id",
		"kind",
		"chatId",
		"toolCallId",
		"status",
		"activity",
		"createdAt",
		"updatedAt",
		"error",
		"result",
	]);
	assert.equal(response.body.jobs[0].error, "Invalid PDF structure.");
	assert.equal(response.body.jobs[2].error, "Aborted by learner");
});

test("GET /api/jobs returns an empty list for a chat with no jobs", async () => {
	const response = await get("/api/jobs?chatId=chat_mv293wv5_10656952");
	assertJsonResponse(response);
	assert.deepEqual(response.body, { jobs: [], turnInFlight: false });
});

test("GET /api/jobs validates chatId", async () => {
	const invalid = await get("/api/jobs?chatId=bad!");
	assertJsonResponse(invalid, 400);
	assert.deepEqual(invalid.body, { error: "Invalid chatId" });

	const empty = await get("/api/jobs?chatId=");
	assertJsonResponse(empty, 400);
	assert.deepEqual(empty.body, { error: "chatId query parameter is required" });

	const missing = await get("/api/jobs");
	assert.equal(missing.status, 400);
	assert.equal(missing.text, "");
	assert.equal(missing.headers.get("content-type"), null);
});

test("GET /api/activity returns the empty activity feed", async () => {
	const response = await get("/api/activity");
	assertJsonResponse(response);
	assertKeys(response.body, ["jobs", "pluginWorkers", "extractions", "graphRevision"]);
	assert.deepEqual(response.body.jobs, []);
	assert.deepEqual(response.body.pluginWorkers, []);
	assert.deepEqual(response.body.extractions, []);
	assert.equal(typeof response.body.graphRevision, "number");
	assert.ok(response.body.graphRevision > 0);
});

test("GET /api/search reports no configured search engine", async () => {
	const response = await get("/api/search");
	assertJsonResponse(response);
	assert.deepEqual(response.body, {
		available: false,
		engine: null,
		reason: "no search engine configured — set a search API key for Tavily, Brave, Exa, Firecrawl, Ollama, or DeepSeek Search",
	});
});

test("GET /api/models returns the model catalog shape", async () => {
	const response = await get("/api/models");
	assertJsonResponse(response);
	assert.equal(response.headers.get("cache-control"), "no-store");
	assertKeys(response.body, ["models", "defaults", "rolePins", "slots", "providers"]);
	assert.deepEqual(response.body.models, []);
	assert.deepEqual(response.body.defaults, {
		model: { provider: "openrouter", id: "deepseek/deepseek-v4.1-flash" },
		thinkingLevel: "low",
	});
	assertKeys(response.body.rolePins, [
		"researcher",
		"demoBuilder",
		"visualMaker",
		"extractor",
		"auditor",
		"sideQuestion",
	]);
	assert.deepEqual(response.body.slots, goldenSettings.models);
	assert.equal(response.body.providers.length, 41);
	assert.deepEqual(
		response.body.providers.map((provider) => provider.id),
		[...response.body.providers.map((provider) => provider.id)].sort(),
	);
	for (const provider of response.body.providers) {
		assertKeys(provider, ["id", "envVar", "keyPresent"]);
		assert.equal(provider.keyPresent, false);
	}
	assert.ok(response.body.providers.some((provider) => provider.id === "openrouter"));
});

test("GET /api/keys returns masked key statuses and provider list", async () => {
	const response = await get("/api/keys");
	assertJsonResponse(response);
	assertKeys(response.body, ["keys", "providers"]);
	assert.deepEqual(
		response.body.keys.map((key) => key.id),
		[
			"DEEPGRAM_API_KEY",
			"TAVILY_API_KEY",
			"BRAVE_API_KEY",
			"EXA_API_KEY",
			"FIRECRAWL_API_KEY",
			"OLLAMA_API_KEY",
			"DEEPSEEK_SEARCH_API_KEY",
		],
	);
	for (const key of response.body.keys) {
		assertKeys(key, ["id", "info", "present", "masked", "source", "shadowedByEnv"]);
		assertKeys(key.info, ["id", "label", "description", "docsUrl"]);
		assert.equal(key.present, false);
		assert.equal(key.masked, null);
		assert.equal(key.source, "none");
		assert.equal(key.shadowedByEnv, false);
	}
	assert.equal(response.body.providers.length, 36);
	assert.deepEqual(
		response.body.providers.map((provider) => provider.id),
		[...response.body.providers.map((provider) => provider.id)].sort(),
	);
	for (const provider of response.body.providers) {
		const keys = ["id", "envVar", "label"];
		if ("legacyEnvVar" in provider) keys.push("legacyEnvVar");
		assertKeys(provider, keys);
	}
	assert.deepEqual(response.body.providers[0], { id: "ant-ling", envVar: "ANT_LING_API_KEY", label: "Ant Ling" });
	assert.deepEqual(
		response.body.providers
			.filter((provider) => "legacyEnvVar" in provider)
			.map((provider) => `${provider.id}:${provider.legacyEnvVar}`),
		[
			"qwen-token-plan:QWEN_TOKEN_PLAN_API_KEY",
			"qwen-token-plan-cn:QWEN_TOKEN_PLAN_CN_API_KEY",
			"qwen-token-plan-individual:QWEN_TOKEN_PLAN_API_KEY",
			"qwen-token-plan-individual-cn:QWEN_TOKEN_PLAN_CN_API_KEY",
		],
	);
});

test("GET /api/custom-provider returns the unconfigured custom provider", async () => {
	const response = await get("/api/custom-provider");
	assertJsonResponse(response);
	assert.equal(response.headers.get("cache-control"), "no-store");
	assert.equal(normalizeEtag(response.headers.get("etag")), '"<etag>"');
	assert.deepEqual(response.body, {
		baseUrl: "",
		authMode: "keyless",
		models: [],
		overrides: {},
		manualModels: [],
		keyPresent: false,
		keySource: "none",
		keyReuseRequired: false,
	});
});

test("GET /api/subscriptions requires the same-origin header and reports unauthenticated state", async () => {
	const refused = await get("/api/subscriptions");
	assertJsonResponse(refused, 403);
	assert.equal(refused.headers.get("cache-control"), "no-store");
	assert.equal(refused.headers.get("referrer-policy"), "no-referrer");
	assert.equal(refused.headers.get("x-content-type-options"), "nosniff");
	assert.deepEqual(refused.body, { error: "Subscription controls require a same-origin LearnHarness request." });

	const crossSite = await get("/api/subscriptions", {
		headers: { "x-learnharness-subscriptions": "1", "sec-fetch-site": "cross-site" },
	});
	assertJsonResponse(crossSite, 403);
	assert.deepEqual(crossSite.body, { error: "Subscription controls require a same-origin LearnHarness request." });

	const response = await get("/api/subscriptions", { headers: { "x-learnharness-subscriptions": "1" } });
	assertJsonResponse(response);
	assert.equal(response.headers.get("cache-control"), "no-store");
	assert.equal(response.headers.get("referrer-policy"), "no-referrer");
	assert.equal(response.headers.get("x-content-type-options"), "nosniff");
	assertKeys(response.body, ["chatgpt", "native"]);
	assert.deepEqual(response.body.chatgpt, {
		available: true,
		pending: false,
		allowBackgroundUse: true,
		activeId: null,
		accounts: [],
		error: null,
		catalogError: null,
	});
	assert.deepEqual(
		response.body.native.map((entry) => entry.providerId),
		["github-copilot", "xai"],
	);
	for (const entry of response.body.native) {
		assertKeys(entry, [
			"providerId",
			"available",
			"connected",
			"pending",
			"committing",
			"allowBackgroundUse",
			"connectionId",
			"epoch",
			"authorityRevision",
			"revision",
		]);
		assert.equal(entry.available, true);
		assert.equal(entry.connected, false);
		assert.equal(entry.pending, false);
		assert.equal(entry.committing, false);
		assert.equal(entry.allowBackgroundUse, true);
		assert.equal(entry.connectionId, null);
		assert.equal(entry.epoch, 0);
		assert.equal(entry.authorityRevision, 0);
		assert.equal(entry.revision, 1);
	}
});

test("GET /api/antigravity requires the same-origin header and reports disabled", async () => {
	const refused = await get("/api/antigravity");
	assertJsonResponse(refused, 403);
	assert.equal(refused.headers.get("cache-control"), "no-store");
	assert.equal(refused.headers.get("x-content-type-options"), "nosniff");
	assert.deepEqual(refused.body, { error: "Antigravity checks require a same-origin LearnHarness request." });

	const disabled = await get("/api/antigravity", { headers: { "x-learnharness-antigravity": "1" } });
	assertJsonResponse(disabled, 403);
	assert.equal(disabled.headers.get("cache-control"), "no-store");
	assert.equal(disabled.headers.get("x-content-type-options"), "nosniff");
	assert.deepEqual(disabled.body, { error: "Antigravity is disabled." });
});

test("GET /api/claude-code requires the same-origin header and reports disabled", async () => {
	const refused = await get("/api/claude-code");
	assertJsonResponse(refused, 403);
	assert.equal(refused.headers.get("cache-control"), "no-store");
	assert.equal(refused.headers.get("x-content-type-options"), "nosniff");
	assert.deepEqual(refused.body, { error: "Claude Code checks require a same-origin LearnHarness request." });

	const disabled = await get("/api/claude-code", { headers: { "x-learnharness-claude-code": "1" } });
	assertJsonResponse(disabled, 403);
	assert.equal(disabled.headers.get("cache-control"), "no-store");
	assert.equal(disabled.headers.get("x-content-type-options"), "nosniff");
	assert.deepEqual(disabled.body, { error: "Claude Code is disabled." });
});

test("GET /api/stt/custom-key reports no custom key", async () => {
	const response = await get("/api/stt/custom-key");
	assertJsonResponse(response);
	assert.equal(response.headers.get("cache-control"), "no-store");
	assert.deepEqual(response.body, { keyPresent: false });
});

test("GET /api/stt/token refuses without a Deepgram key", async () => {
	const response = await get("/api/stt/token");
	assertJsonResponse(response, 503);
	assert.deepEqual(response.body, {
		message: "No DEEPGRAM_API_KEY — add it to auth.json (desktop) or .env.local (dev).",
	});
});

test("GET /api/settings/prompts returns the effective prompt segments", async () => {
	const response = await get("/api/settings/prompts");
	assertJsonResponse(response);
	assertKeys(response.body, ["prober", "teacher", "practice"]);
	assert.deepEqual(
		response.body.prober.map((segment) => segment.path),
		[
			"system-prompt.md",
			"prober/10-probe-doctrine.md",
			"shared/10-voice.md",
			"shared/15-accuracy.md",
			"shared/16-mental-model.md",
			"shared/17-learning-evidence.md",
			"shared/18-saved-session-evidence.md",
			"shared/20-question-tools.md",
			"shared/25-confidence.md",
			"shared/30-learner-files.md",
			"shared/35-side-conversations.md",
			"shared/40-formatting.md",
		],
	);
	assert.deepEqual(
		response.body.teacher.map((segment) => segment.path),
		[
			"system-prompt.md",
			"teacher/05-method.md",
			"teacher/10-planning.md",
			"teacher/20-teaching.md",
			"teacher/28-predictions.md",
			"teacher/30-question-principles.md",
			"teacher/40-jobs.md",
			"teacher/50-demos.md",
			"teacher/55-images.md",
			"shared/10-voice.md",
			"shared/15-accuracy.md",
			"shared/16-mental-model.md",
			"shared/17-learning-evidence.md",
			"shared/18-saved-session-evidence.md",
			"shared/20-question-tools.md",
			"shared/25-confidence.md",
			"shared/30-learner-files.md",
			"shared/35-side-conversations.md",
			"shared/40-formatting.md",
		],
	);
	assert.deepEqual(
		response.body.practice.map((segment) => segment.path),
		[
			"practice/00-base.md",
			"practice/10-doctrine.md",
			"shared/10-voice.md",
			"shared/15-accuracy.md",
			"shared/16-mental-model.md",
			"shared/17-learning-evidence.md",
			"shared/18-saved-session-evidence.md",
			"shared/35-side-conversations.md",
			"shared/40-formatting.md",
		],
	);
	for (const segments of [response.body.prober, response.body.teacher, response.body.practice]) {
		for (const segment of segments) {
			assertKeys(segment, ["path", "sourceText", "overrideText", "enabled", "shared"]);
			assert.equal(typeof segment.sourceText, "string");
			assert.ok(segment.sourceText.length > 0);
			assert.equal(segment.overrideText, null);
			assert.equal(segment.enabled, false);
			assert.equal(segment.shared, segment.path === "system-prompt.md" || segment.path.startsWith("shared/"));
		}
	}
});
