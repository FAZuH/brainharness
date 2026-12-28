/**
 * In-process @brainharness/sdk integration tests.
 *
 * Boots the real Effect HttpApi router via `BrainHarness.create()` with zero
 * TCP ports and isolated temporary `LH_DATA_DIR` / `LH_AUTH_FILE` paths.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "bh-sdk-test-"));
process.env.LH_DATA_DIR = TMP_DIR;
process.env.LH_AUTH_FILE = path.join(TMP_DIR, "auth.json");
delete process.env.LH_DESKTOP_SERVER;
delete process.env.LH_DESKTOP_API_SECRET;
delete process.env.LH_ALLOWED_HOSTS;

const { BrainHarness } = await import("@brainharness/sdk");
const { emit } = await import("@brainharness/schema/events");

after(() => {
	fs.rmSync(TMP_DIR, { recursive: true, force: true });
});

const CUSTOM_THEME = {
	name: "SDK Smoke Theme",
	mode: "dark" as const,
	colors: {
		background: "#101218",
		surface: "#181c26",
		border: "#2a3142",
		text: "#e6edf3",
		textMuted: "#8b949e",
		accent: "#58a6ff",
		bold: "#79c0ff",
		italic: "#d2a8ff",
		code: "#ffa657",
		error: "#f85149",
		success: "#3fb950",
		warning: "#d29922",
	},
};

describe("@brainharness/sdk in-process host", () => {
	it("serves boot, settings, themes, chats, graph, plugins, openapi, access guard, and SSE events cleanly", async () => {
		const app = await BrainHarness.create({ initializeRuntime: false });
		try {
			// boot.get() on a fresh data dir (appearance is omitted when undefined in JSON)
			const boot = await app.boot.get();
			assert.ok("theme" in boot);
			assert.ok("vars" in boot);
			assert.ok("configured" in boot);
			assert.ok("graphRendering" in boot);
			assert.ok("modelDisplay" in boot);
			assert.equal(boot.appearance, undefined);

			// settings.get() and settings.updateSection()
			const initialSettings = await app.settings.get();
			assert.ok(initialSettings !== null && typeof initialSettings === "object");
			const updatedSettings = await app.settings.updateSection({
				section: "appearance",
				payload: {
					theme: "default",
					background: "#111111",
				},
			});
			assert.ok(updatedSettings && typeof updatedSettings === "object");
			const settingsObj = (updatedSettings as { settings?: { appearance?: { background?: string } } }).settings;
			assert.equal(settingsObj?.appearance?.background, "#111111");

			// boot.get() reflects the updated appearance section
			const bootAfterSettings = await app.boot.get();
			assert.equal(bootAfterSettings.appearance?.background, "#111111");

			// themes.list(), create(), delete()
			const themesBefore = await app.themes.list();
			assert.ok(Array.isArray(themesBefore.themes));
			assert.ok(themesBefore.themes.some((t) => t.id === "default" && t.builtin));

			const createdTheme = await app.themes.create({ payload: CUSTOM_THEME });
			assert.equal(createdTheme.theme.id, "sdk-smoke-theme");
			assert.equal(createdTheme.theme.builtin, false);

			const themesAfterCreate = await app.themes.list();
			assert.ok(themesAfterCreate.themes.some((t) => t.id === "sdk-smoke-theme"));

			const deletedTheme = await app.themes.delete({ id: createdTheme.theme.id });
			assert.equal(deletedTheme.theme.name, CUSTOM_THEME.name);

			const themesAfterDelete = await app.themes.list();
			assert.ok(!themesAfterDelete.themes.some((t) => t.id === "sdk-smoke-theme"));

			// chats.create(), list(), get(), rename(), delete()
			const createdChat = await app.chats.create({ payload: { title: "SDK Test" } });
			assert.ok(typeof createdChat.id === "string" && createdChat.id.length > 0);
			assert.equal(createdChat.title, "SDK Test");

			const chatList = await app.chats.list();
			assert.ok(chatList.chats.some((c) => c.id === createdChat.id));

			const chatDetail = (await app.chats.get({ id: createdChat.id })) as Record<string, unknown>;
			assert.equal(chatDetail.id, createdChat.id);
			assert.equal(chatDetail.hasRecord, true);
			assert.equal(chatDetail.pluginRecordBoundPractice, false);
			assert.ok("jobs" in chatDetail);
			assert.ok("modelDisplay" in chatDetail);
			assert.equal("sessionKindBinding" in chatDetail, false, "sessionKindBinding must not leak from GET /api/chats/:id");

			const renamed = await app.chats.rename({ id: createdChat.id, payload: { title: "SDK Test Renamed" } });
			assert.equal(renamed.title, "SDK Test Renamed");

			const deletedChat = await app.chats.delete({ id: createdChat.id, mode: "preserve" });
			assert.equal(deletedChat.ok, true);
			assert.equal(deletedChat.mode, "preserve");

			// graph.get()
			const graph = await app.graph.get();
			assert.ok(graph !== null && typeof graph === "object");

			// plugins.list()
			const plugins = await app.plugins.list();
			assert.ok(plugins !== null && typeof plugins === "object");

			// /openapi.json returns 57 paths
			const openapiRes = await app.fetch("http://brainharness.localhost/openapi.json");
			assert.equal(openapiRes.status, 200);
			const openapi = (await openapiRes.json()) as { paths?: Record<string, unknown> };
			assert.ok(openapi.paths && typeof openapi.paths === "object");
			assert.equal(Object.keys(openapi.paths).length, 57);

			// DNS-rebinding protection: Host: evil.example returns 403
			const rebindingRes = await app.fetch("http://brainharness.localhost/api/boot", {
				headers: { Host: "evil.example" },
			});
			assert.equal(rebindingRes.status, 403);

			// Clean events.stream SSE subscribe + iterator return + abort
			const ac = new AbortController();
			const stream = await app.events.stream({ signal: ac.signal });
			const reader = stream[Symbol.asyncIterator]();

			const nextEventPromise = reader.next();
			emit("chats-changed", {});
			const first = await nextEventPromise;
			assert.equal(first.done, false);
			assert.equal(first.value?.event, "chats-changed");

			// Note: aborting `ac` before closing `reader` currently hits an unhandled
			// AbortError in packages/client/src/promise/sse.ts (`void reader.cancel(...)`).
			await reader.return?.();
			ac.abort();

			// Also verify raw fetch SSE stream aborts cleanly without leaking
			const rawAc = new AbortController();
			const rawRes = await app.fetch("http://brainharness.localhost/api/events", { signal: rawAc.signal });
			assert.equal(rawRes.status, 200);
			const rawReader = rawRes.body!.getReader();
			const rawNext = rawReader.read();
			emit("chats-changed", {});
			assert.equal((await rawNext).done, false);
			rawAc.abort();
			await rawReader.cancel().catch(() => {});
		} finally {
			await app.close();
		}
	});

	it("supports Symbol.asyncDispose cleanup while an SSE stream is open", async () => {
		const app = await BrainHarness.create({ initializeRuntime: false });
		assert.equal(typeof app[Symbol.asyncDispose], "function");

		const ac = new AbortController();
		const stream = await app.events.stream({ signal: ac.signal });
		const reader = stream[Symbol.asyncIterator]();
		const pending = reader.next().catch(() => ({ done: true as const, value: undefined }));

		await app[Symbol.asyncDispose]();
		await pending;
		await assert.rejects(() => app.boot.get(), /closed/i);
	});
});
