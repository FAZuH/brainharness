import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { diffSnapshots, snapshotDir, withCaseServer } from "./lib/env.mjs";
import { call } from "./lib/http.mjs";
import { assertContentType, assertJsonResponse } from "./lib/normalize.mjs";

const SPAWNED = process.env.CONTRACT_SPAWNED === "1";
const skip = !SPAWNED;
const FIXTURES = path.resolve(import.meta.dirname, "fixtures", "stored-formats");

const fixtureSettings = JSON.parse(fs.readFileSync(path.join(FIXTURES, "settings.json"), "utf8"));
const fixtureChat = JSON.parse(fs.readFileSync(path.join(FIXTURES, "chats", "chat_contract_stored.json"), "utf8"));
const fixtureJob = JSON.parse(fs.readFileSync(path.join(FIXTURES, "jobs", "job_contract_stored.json"), "utf8"));
const fixtureOrganization = JSON.parse(fs.readFileSync(path.join(FIXTURES, "graph", "source-organization.json"), "utf8"));
const fixtureTheme = JSON.parse(fs.readFileSync(path.join(FIXTURES, "themes", "contract-custom.json"), "utf8"));

const SNAPSHOT_ID = "a".repeat(64);

test("stored data formats open unchanged through the read routes", { skip }, async () => {
	await withCaseServer(
		"stored-formats",
		{
			mutate(instance) {
				fs.cpSync(FIXTURES, instance.dataDir, { recursive: true });
			},
		},
		async (server) => {
			const base = server.url;
			const before = snapshotDir(server.instance.dataDir);

			const themes = await call(base, "GET", "/api/themes");
			assertJsonResponse(themes);
			const customTheme = themes.body.themes.find((theme) => theme.id === "contract-custom");
			assert.deepEqual(customTheme, { ...fixtureTheme, id: "contract-custom", builtin: false });
			assert.ok(themes.body.themes.some((theme) => theme.id === "default" && theme.builtin === true));

			const boot = await call(base, "GET", "/api/boot");
			assertJsonResponse(boot);
			assert.equal(boot.body.theme.id, "contract-custom");
			assert.equal(boot.body.theme.name, "Contract Custom");
			assert.equal(boot.body.theme.mode, "light");
			assert.equal(boot.body.theme.builtin, false);
			assert.deepEqual(boot.body.theme.colors, fixtureTheme.colors);
			assert.equal(boot.body.vars["--background"], "#fafafa");
			assert.equal(boot.body.vars["--foreground"], "#111111");
			assert.equal(boot.body.configured, true);
			assert.deepEqual(boot.body.modelDisplay, {
				model: { provider: "openrouter", id: "deepseek/deepseek-v4.1-flash" },
				thinkingLevel: "low",
				levels: ["off", "low", "high", "max"],
			});

			const settings = await call(base, "GET", "/api/settings");
			assertJsonResponse(settings);
			assert.deepEqual(settings.body.settings, fixtureSettings);
			assert.equal(settings.body.dictationEngine, "custom");

			const customProvider = await call(base, "GET", "/api/custom-provider");
			assertJsonResponse(customProvider);
			assert.equal(customProvider.body.baseUrl, "http://127.0.0.1:9/v1");
			assert.equal(customProvider.body.authMode, "keyless");
			assert.deepEqual(customProvider.body.models, fixtureSettings.customProvider.models);
			assert.deepEqual(customProvider.body.overrides, fixtureSettings.customProvider.overrides);
			assert.deepEqual(customProvider.body.manualModels, fixtureSettings.customProvider.manualModels);
			assert.equal(customProvider.body.keyPresent, false);
			assert.equal(customProvider.body.keySource, "none");
			assert.equal(customProvider.body.keyReuseRequired, false);

			const prompts = await call(base, "GET", "/api/settings/prompts");
			assertJsonResponse(prompts);
			for (const role of ["teacher", "prober", "practice"]) {
				const voice = prompts.body[role].find((segment) => segment.path === "shared/10-voice.md");
				assert.ok(voice, `${role} should include shared/10-voice.md`);
				assert.equal(voice.overrideText, "Contract override voice.\n");
				assert.equal(voice.enabled, true);
				assert.equal(voice.shared, true);
			}
			for (const role of ["teacher", "prober"]) {
				const basePrompt = prompts.body[role].find((segment) => segment.path === "system-prompt.md");
				assert.ok(basePrompt, `${role} should include system-prompt.md`);
				assert.equal(basePrompt.overrideText, "Contract override base.\n");
				assert.equal(basePrompt.enabled, false);
			}

			const sources = await call(base, "GET", "/api/graph/sources");
			assertJsonResponse(sources);
			assert.deepEqual(sources.body.organization, fixtureOrganization);
			const renamed = sources.body.sources.find((source) => source.id === "src_d29e7ef2599a");
			assert.equal(renamed.label, "Contract Database Notes");
			const untouched = sources.body.sources.find((source) => source.id === "src_c4f225a782f1");
			assert.equal(untouched.label, "learn computer");

			const graph = await call(base, "GET", "/api/graph");
			assertJsonResponse(graph);
			assert.equal(graph.body.nodes.length, 371);
			assert.equal(graph.body.fileSources.src_d29e7ef2599a, "learn database.md");
			const cluster = graph.body.clusters.find((entry) => entry.id === "src_d29e7ef2599a");
			assert.equal(cluster.label, "Contract Database Notes");

			const renderSettings = await call(base, "GET", "/api/graph/render-settings");
			assertJsonResponse(renderSettings);
			assert.equal(typeof renderSettings.body.nodeSize, "number");

			const costs = await call(base, "GET", "/api/graph/costs");
			assertJsonResponse(costs);
			const chatRun = costs.body.runs.find((run) => run.title === "Contract stored formats");
			assert.ok(chatRun, "expected the stored chat extraction run in graph costs");
			assert.equal(chatRun.kind, "extraction");
			assert.equal(typeof chatRun.dollars, "number");
			assert.ok(chatRun.dollars > 0);

			const chats = await call(base, "GET", "/api/chats");
			assertJsonResponse(chats);
			const summary = chats.body.chats.find((chat) => chat.id === "chat_contract_stored");
			assert.ok(summary);
			assert.equal(summary.title, "Contract stored formats");
			assert.equal(summary.kind, "teach");
			assert.equal(summary.messageCount, 0);

			const chat = await call(base, "GET", "/api/chats/chat_contract_stored");
			assertJsonResponse(chat);
			assert.equal(chat.body.id, "chat_contract_stored");
			assert.equal(chat.body.title, "Contract stored formats");
			assert.equal(chat.body.version, 2);
			assert.equal(chat.body.messages.length, 0);
			assert.equal("imageSnapshots" in chat.body, false);
			assert.deepEqual(chat.body.sideChats, fixtureChat.sideChats);
			assert.equal(chat.body.turnInFlight, false);
			assert.equal(chat.body.jobs.length, 1);
			assert.equal(chat.body.jobs[0].id, "job_contract_stored");

			const image = await call(base, "GET", `/api/chats/chat_contract_stored/images/${SNAPSHOT_ID}`);
			assertJsonResponse(image);
			assert.equal(image.headers.get("cache-control"), "private, no-store");
			assert.deepEqual(image.body, fixtureChat.imageSnapshots[SNAPSHOT_ID]);

			const missingImage = await call(base, "GET", `/api/chats/chat_contract_stored/images/${"b".repeat(64)}`);
			assertJsonResponse(missingImage, 404);
			assert.deepEqual(missingImage.body, { error: "Not found" });

			const sideList = await call(base, "GET", "/api/chats/chat_contract_stored/side-chats");
			assertJsonResponse(sideList);
			assert.deepEqual(sideList.body, { threads: fixtureChat.sideChats, answering: {} });

			const watch = await call(base, "GET", "/api/chats/chat_contract_stored/side-chats/side_contract_thread");
			assert.equal(watch.status, 200);
			assertContentType(watch, "application/x-ndjson");
			const frames = watch.text.trim().split("\n").map((line) => JSON.parse(line));
			assert.deepEqual(frames, [
				{ type: "thread", thread: fixtureChat.sideChats[0] },
				{ type: "done", thread: fixtureChat.sideChats[0] },
			]);

			const jobs = await call(base, "GET", "/api/jobs?chatId=chat_contract_stored");
			assertJsonResponse(jobs);
			assert.equal(jobs.body.turnInFlight, false);
			assert.deepEqual(jobs.body.jobs, [fixtureJob]);

			assert.deepEqual(diffSnapshots(before, snapshotDir(server.instance.dataDir)), []);
		},
	);
});
