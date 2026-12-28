import assert from "node:assert/strict";
import { test } from "node:test";
import { withCaseServer } from "./lib/env.mjs";
import { call, getJson } from "./lib/http.mjs";
import { assertJsonResponse, assertKeys } from "./lib/normalize.mjs";

const SPAWNED = process.env.CONTRACT_SPAWNED === "1";
const skip = !SPAWNED;

const THEME_COLORS = {
	background: "#000000",
	surface: "#111111",
	border: "#222222",
	text: "#ffffff",
	textMuted: "#aaaaaa",
	accent: "#ff0000",
	bold: "#ffffff",
	italic: "#ffffff",
	code: "#00ff00",
	error: "#ff0000",
	success: "#00ff00",
	warning: "#ffff00",
};

test("POST /api/themes creates a custom theme and DELETE removes it", { skip }, async () => {
	await withCaseServer("themes", {}, async (server) => {
		const base = server.url;
		const body = { name: "Contract Theme", mode: "dark", colors: THEME_COLORS };

		const created = await call(base, "POST", "/api/themes", { body });
		assertJsonResponse(created, 201);
		assertKeys(created.body, ["theme"]);
		assertKeys(created.body.theme, ["name", "mode", "colors", "id", "builtin"]);
		assert.equal(created.body.theme.id, "contract-theme");
		assert.equal(created.body.theme.name, "Contract Theme");
		assert.equal(created.body.theme.mode, "dark");
		assert.equal(created.body.theme.builtin, false);
		assert.deepEqual(created.body.theme.colors, THEME_COLORS);

		const listed = await call(base, "GET", "/api/themes");
		assertJsonResponse(listed);
		assert.ok(listed.body.themes.some((theme) => theme.id === "contract-theme"));

		const duplicate = await call(base, "POST", "/api/themes", { body });
		assertJsonResponse(duplicate, 201);
		assert.equal(duplicate.body.theme.id, "contract-theme-2");

		const themesBeforeInvalid = await getJson(base, "/api/themes");

		const missingMode = await call(base, "POST", "/api/themes", { body: { name: "Bad" } });
		assertJsonResponse(missingMode, 400);
		assert.deepEqual(missingMode.body, { error: 'mode must be "dark" or "light"' });

		const malformed = await call(base, "POST", "/api/themes", {
			body: "{bad",
			raw: true,
			headers: { "content-type": "application/json" },
		});
		assertJsonResponse(malformed, 400);
		assert.deepEqual(malformed.body, { error: "body must be JSON" });

		const builtin = await call(base, "DELETE", "/api/themes/default");
		assertJsonResponse(builtin, 400);
		assert.deepEqual(builtin.body, { error: '"default" is a built-in theme' });

		const unknown = await call(base, "DELETE", "/api/themes/nope");
		assertJsonResponse(unknown, 404);
		assert.deepEqual(unknown.body, { error: 'unknown theme "nope"' });

		assert.deepEqual(await getJson(base, "/api/themes"), themesBeforeInvalid);

		const removed = await call(base, "DELETE", "/api/themes/contract-theme");
		assertJsonResponse(removed);
		assert.equal(removed.body.theme.id, "contract-theme");
		const afterRemove = await call(base, "GET", "/api/themes");
		assertJsonResponse(afterRemove);
		assert.ok(!afterRemove.body.themes.some((theme) => theme.id === "contract-theme"));
		assert.ok(afterRemove.body.themes.some((theme) => theme.id === "contract-theme-2"));

		const removedSecond = await call(base, "DELETE", "/api/themes/contract-theme-2");
		assertJsonResponse(removedSecond);
		assert.equal(removedSecond.body.theme.id, "contract-theme-2");
	});
});

test("PUT /api/settings/:section replaces one section and validates it", { skip }, async () => {
	await withCaseServer("settings-sections", {}, async (server) => {
		const base = server.url;

		const general = await call(base, "PUT", "/api/settings/general", { body: { autoUpdate: true } });
		assertJsonResponse(general);
		assert.deepEqual(general.body.settings.general, { autoUpdate: true });

		const badGeneral = await call(base, "PUT", "/api/settings/general", { body: { autoUpdate: "yes" } });
		assertJsonResponse(badGeneral, 400);
		assert.deepEqual(badGeneral.body, { error: "autoUpdate must be a boolean" });
		assert.deepEqual((await getJson(base, "/api/settings")).settings.general, { autoUpdate: true });

		const settingsBeforeUnknown = await getJson(base, "/api/settings");
		const unknownSection = await call(base, "PUT", "/api/settings/nope", { body: {} });
		assertJsonResponse(unknownSection, 404);
		assert.deepEqual(unknownSection.body, {
			error: 'unknown settings section "nope"',
			supported: [
				"general",
				"chat",
				"agent",
				"appearance",
				"graph",
				"records",
				"compaction",
				"models",
				"dictation",
				"claudeCode",
				"antigravity",
			],
		});
		assert.deepEqual(await getJson(base, "/api/settings"), settingsBeforeUnknown);

		const settingsBeforeBadTheme = await getJson(base, "/api/settings");
		const badTheme = await call(base, "PUT", "/api/settings/appearance", { body: { theme: "nope" } });
		assertJsonResponse(badTheme, 400);
		assert.deepEqual(badTheme.body, { error: 'unknown theme "nope"' });
		assert.deepEqual(await getJson(base, "/api/settings"), settingsBeforeBadTheme);

		const appearance = await call(base, "PUT", "/api/settings/appearance", { body: { theme: "default" } });
		assertJsonResponse(appearance);
		assert.deepEqual(appearance.body.settings.appearance, { theme: "default" });

		const chat = await call(base, "PUT", "/api/settings/chat", {
			body: { model: { provider: "openrouter", id: "deepseek/deepseek-v4.1-flash" }, thinkingLevel: "high" },
		});
		assertJsonResponse(chat);
		assert.equal("chat" in chat.body.settings, false);

		const settingsBeforeBadChat = await getJson(base, "/api/settings");
		const badChat = await call(base, "PUT", "/api/settings/chat", {
			body: { model: { provider: "nope", id: "nope" } },
		});
		assertJsonResponse(badChat, 400);
		assert.match(badChat.body.error, /^Unknown provider "nope"/);
		assert.deepEqual(await getJson(base, "/api/settings"), settingsBeforeBadChat);

		const agent = await call(base, "PUT", "/api/settings/agent", { body: {} });
		assertJsonResponse(agent);
		assert.deepEqual(agent.body.settings.agent, {});

		const orphanSwitch = await call(base, "PUT", "/api/settings/agent", {
			body: { prompts: { "system-prompt.md": true } },
		});
		assertJsonResponse(orphanSwitch);
		assert.deepEqual(orphanSwitch.body.settings.agent, {});

		for (const section of ["graph", "compaction", "records", "models", "dictation"]) {
			const response = await call(base, "PUT", `/api/settings/${section}`, { body: {} });
			assertJsonResponse(response);
		}

		const dictation = await call(base, "PUT", "/api/settings/dictation", {
			body: { engine: "openai", language: "en" },
		});
		assertJsonResponse(dictation);
		assert.deepEqual(dictation.body.settings.dictation, { engine: "openai", language: "en" });

		const badDictation = await call(base, "PUT", "/api/settings/dictation", { body: { engine: "bogus" } });
		assertJsonResponse(badDictation, 400);
		assert.deepEqual(badDictation.body, { error: "Unsupported dictation engine" });
		assert.deepEqual((await getJson(base, "/api/settings")).settings.dictation, {
			engine: "openai",
			language: "en",
		});

		const claudeCode = await call(base, "PUT", "/api/settings/claudeCode", { body: { enabled: true } });
		assertJsonResponse(claudeCode);
		assert.deepEqual(claudeCode.body.settings.claudeCode, { enabled: true });

		const antigravity = await call(base, "PUT", "/api/settings/antigravity", { body: { enabled: true } });
		assertJsonResponse(antigravity);
		assert.deepEqual(antigravity.body.settings.antigravity, { enabled: true });

		const malformed = await call(base, "PUT", "/api/settings/general", {
			body: "{bad",
			raw: true,
			headers: { "content-type": "application/json" },
		});
		assertJsonResponse(malformed, 400);
		assert.deepEqual(malformed.body, { error: "Invalid JSON body" });
		assert.deepEqual((await getJson(base, "/api/settings")).settings.general, { autoUpdate: true });

		const persisted = await call(base, "GET", "/api/settings");
		assertJsonResponse(persisted);
		assert.deepEqual(persisted.body.settings.general, { autoUpdate: true });
		assert.deepEqual(persisted.body.settings.appearance, { theme: "default" });
		assert.equal("chat" in persisted.body.settings, false);
		assert.deepEqual(persisted.body.settings.dictation, { engine: "openai", language: "en" });
		assert.deepEqual(persisted.body.settings.claudeCode, { enabled: true });
		assert.deepEqual(persisted.body.settings.antigravity, { enabled: true });
	});
});

test("PUT and DELETE /api/settings/prompts/:path manage prompt overrides", { skip }, async () => {
	await withCaseServer("settings-prompts", {}, async (server) => {
		const base = server.url;

		const saved = await call(base, "PUT", "/api/settings/prompts/shared/10-voice.md", {
			body: { text: "override text" },
		});
		assertJsonResponse(saved);
		assert.deepEqual(saved.body, { path: "shared/10-voice.md", text: "override text" });

		const prompts = await call(base, "GET", "/api/settings/prompts");
		assertJsonResponse(prompts);
		for (const role of ["prober", "teacher", "practice"]) {
			const segment = prompts.body[role].find((entry) => entry.path === "shared/10-voice.md");
			assert.ok(segment, `expected shared/10-voice.md in ${role}`);
			assert.equal(segment.overrideText, "override text");
			assert.equal(segment.enabled, false);
			assert.equal(segment.shared, true);
		}

		const promptsBeforeInvalid = await getJson(base, "/api/settings/prompts");

		const badBody = await call(base, "PUT", "/api/settings/prompts/shared/10-voice.md", { body: { text: 5 } });
		assertJsonResponse(badBody, 400);
		assert.deepEqual(badBody.body, { error: "body must be {text: string}" });

		const malformed = await call(base, "PUT", "/api/settings/prompts/shared/10-voice.md", {
			body: "{bad",
			raw: true,
			headers: { "content-type": "application/json" },
		});
		assertJsonResponse(malformed, 400);
		assert.deepEqual(malformed.body, { error: "body must be {text: string}" });

		for (const pathname of [
			"/api/settings/prompts/nope.md",
			"/api/settings/prompts/..%2f..%2fetc%2fpasswd",
		]) {
			const invalid = await call(base, "PUT", pathname, { body: { text: "x" } });
			assertJsonResponse(invalid, 400);
			assert.deepEqual(invalid.body, { error: "invalid segment path" });
		}

		assert.deepEqual(await getJson(base, "/api/settings/prompts"), promptsBeforeInvalid);

		const deleted = await call(base, "DELETE", "/api/settings/prompts/shared/10-voice.md");
		assertJsonResponse(deleted);
		assert.deepEqual(deleted.body, { path: "shared/10-voice.md", deleted: true, switchCleared: false });

		const afterDelete = await call(base, "GET", "/api/settings/prompts");
		assertJsonResponse(afterDelete);
		for (const role of ["prober", "teacher", "practice"]) {
			const segment = afterDelete.body[role].find((entry) => entry.path === "shared/10-voice.md");
			assert.equal(segment.overrideText, null);
		}

		const invalidDelete = await call(base, "DELETE", "/api/settings/prompts/nope.md");
		assertJsonResponse(invalidDelete, 400);
		assert.deepEqual(invalidDelete.body, { error: "invalid segment path" });
		assert.deepEqual(await getJson(base, "/api/settings/prompts"), afterDelete.body);
	});
});
