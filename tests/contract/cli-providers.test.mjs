import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { diffSnapshots, snapshotDir, withCaseServer } from "./lib/env.mjs";
import { call, getJson } from "./lib/http.mjs";
import { assertJsonResponse } from "./lib/normalize.mjs";

const SPAWNED = process.env.CONTRACT_SPAWNED === "1";
const skip = !SPAWNED;

const AGY_ACP_ARGS = ["acp", "--stdio", "--include-default-customizations=false", "--sandbox"];

function writeExecutable(filePath, content) {
	fs.mkdirSync(path.dirname(filePath), { recursive: true });
	fs.writeFileSync(filePath, content, { mode: 0o755 });
	fs.chmodSync(filePath, 0o755);
}

function agyScript({ version = "1.5.28", failAcp = false } = {}) {
	const acp = failAcp
		? "process.exit(1);"
		: `
  const models = [{ value: "model-a", name: "Model A" }, { value: "model-b", name: "Model B" }];
  const efforts = [{ value: "low", name: "Low" }, { value: "medium", name: "Medium" }, { value: "high", name: "High" }];
  let currentModel = "model-a";
  const configOptions = () => [
    { id: "model", type: "select", currentValue: currentModel, options: models },
    { id: "effort", type: "select", currentValue: "medium", options: efforts },
  ];
  const send = (payload) => process.stdout.write(JSON.stringify(payload) + "\\n");
  const rl = readline.createInterface({ input: process.stdin });
  rl.on("line", (line) => {
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    if (msg.method === "initialize") {
      send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1, agentInfo: { name: "Antigravity ACP Server", version: ${JSON.stringify(version)} }, agentCapabilities: { promptCapabilities: { image: true }, sessionCapabilities: { close: {} } } } });
    } else if (msg.method === "session/new") {
      send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "sess_fake", configOptions: configOptions() } });
    } else if (msg.method === "session/set_config_option") {
      if (msg.params.configId === "model") currentModel = msg.params.value;
      send({ jsonrpc: "2.0", id: msg.id, result: { configOptions: configOptions() } });
    } else if (msg.method === "session/close") {
      send({ jsonrpc: "2.0", id: msg.id, result: {} });
    } else if (msg.id !== undefined) {
      send({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "Method not found" } });
    }
  });
  rl.on("close", () => process.exit(0));
`;
	return `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline");
const args = process.argv.slice(2);
fs.appendFileSync(path.join(process.env.HOME, "agy-invocations.log"), JSON.stringify(args) + "\\n");
if (args.includes("--version")) {
  process.stdout.write(${JSON.stringify(`${version}\n`)});
  process.exit(0);
}
if (args[0] === "acp") {
${acp}
  return;
}
process.exit(1);
`;
}

function claudeScript(version, { logEnv = false } = {}) {
	return `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const args = process.argv.slice(2);
fs.appendFileSync(path.join(process.env.HOME, "claude-invocations.log"), JSON.stringify(args) + "\\n");
${logEnv ? `fs.writeFileSync(path.join(process.env.HOME, "claude-env.json"), JSON.stringify({ desktopSecret: "LH_DESKTOP_API_SECRET" in process.env, desktopServer: "LH_DESKTOP_SERVER" in process.env, configDir: process.env.CLAUDE_CONFIG_DIR ?? null }));` : ""}
if (args.includes("--version")) {
  process.stdout.write(${JSON.stringify(`${version}\n`)});
  process.exit(0);
}
process.exit(1);
`;
}

function writeSyntheticCredentials(home) {
	const files = {
		".claude/.credentials.json": JSON.stringify({
			claudeAiOauth: {
				accessToken: "synthetic-access-token",
				refreshToken: "synthetic-refresh-token",
				expiresAt: 4102444800000,
			},
		}),
		".claude.json": JSON.stringify({ oauthAccount: { emailAddress: "synthetic@example.invalid" } }),
		".agy/credentials.json": JSON.stringify({ token: "synthetic-agy-token" }),
		".config/antigravity/credentials.json": JSON.stringify({ token: "synthetic-agy-token" }),
	};
	for (const [relative, content] of Object.entries(files)) {
		const full = path.join(home, relative);
		fs.mkdirSync(path.dirname(full), { recursive: true });
		fs.writeFileSync(full, content, { mode: 0o600 });
	}
	return [".claude", ".agy", ".config/antigravity"].map((relative) => path.join(home, relative));
}

function readInvocations(home, name) {
	const file = path.join(home, name);
	if (!fs.existsSync(file)) return [];
	return fs
		.readFileSync(file, "utf8")
		.split("\n")
		.filter(Boolean)
		.map((line) => JSON.parse(line));
}

test("GET /api/antigravity discovers models from an enabled fake agy CLI and caches them", { skip }, async () => {
	await withCaseServer(
		"cli-antigravity-ok",
		{
			mutate(instance) {
				writeExecutable(path.join(instance.home, ".local", "bin", "agy"), agyScript());
				writeSyntheticCredentials(instance.home);
			},
		},
		async (server) => {
			const base = server.url;
			const home = server.instance.home;
			const credentialDirs = [".claude", ".agy", ".config/antigravity"].map((relative) => path.join(home, relative));
			const before = credentialDirs.map((dir) => snapshotDir(dir));

			const enabled = await call(base, "PUT", "/api/settings/antigravity", { body: { enabled: true } });
			assertJsonResponse(enabled);
			assert.equal(enabled.body.settings.antigravity.enabled, true);

			const headers = { origin: base, "x-learnharness-antigravity": "1" };
			const status = await call(base, "GET", "/api/antigravity", { headers });
			assertJsonResponse(status);
			assert.equal(status.headers.get("cache-control"), "no-store");
			assert.equal(status.headers.get("x-content-type-options"), "nosniff");
			assert.deepEqual(status.body, {
				state: "meets-minimum",
				version: "1.5.28",
				minimumVersion: "1.5.28",
				modelCount: 2,
			});

			const invocations = readInvocations(home, "agy-invocations.log");
			assert.deepEqual(invocations, [["--version"], AGY_ACP_ARGS]);

			const cached = await call(base, "GET", "/api/antigravity?refresh=cached", { headers });
			assertJsonResponse(cached);
			assert.deepEqual(cached.body, status.body);
			assert.equal(readInvocations(home, "agy-invocations.log").length, 2, "cached refresh must not spawn the CLI");

			const forced = await call(base, "GET", "/api/antigravity?refresh=1", { headers });
			assertJsonResponse(forced);
			assert.deepEqual(forced.body, status.body);
			assert.equal(readInvocations(home, "agy-invocations.log").length, 4);

			const catalog = await getJson(base, "/api/models");
			const provider = catalog.providers.find((entry) => entry.id === "antigravity");
			assert.ok(provider, "expected the antigravity provider row");
			assert.equal(provider.keyPresent, true);
			const models = catalog.models.filter((model) => model.provider === "antigravity");
			assert.deepEqual(
				models.map((model) => model.id),
				["model-a", "model-b"],
			);
			for (const model of models) {
				assert.equal(model.cost, null);
				assert.equal(model.contextWindow, null);
				assert.equal(model.maxTokens, null);
				assert.equal(model.reasoning, true);
			}

			const after = credentialDirs.map((dir) => snapshotDir(dir));
			assert.deepEqual(diffSnapshots(before[0], after[0]), []);
			assert.deepEqual(diffSnapshots(before[1], after[1]), []);
			assert.deepEqual(diffSnapshots(before[2], after[2]), []);
		},
	);
});

test("GET /api/antigravity reports outdated, unparseable, discovery-failed, and missing CLIs", { skip }, async () => {
	await withCaseServer(
		"cli-antigravity-states",
		{
			mutate(instance) {
				writeExecutable(path.join(instance.home, ".local", "bin", "agy"), agyScript({ version: "1.5.27" }));
				writeSyntheticCredentials(instance.home);
			},
		},
		async (server) => {
			const base = server.url;
			const home = server.instance.home;
			const binary = path.join(home, ".local", "bin", "agy");
			const credentialDirs = [".claude", ".agy", ".config/antigravity"].map((relative) => path.join(home, relative));
			const before = credentialDirs.map((dir) => snapshotDir(dir));

			const enabled = await call(base, "PUT", "/api/settings/antigravity", { body: { enabled: true } });
			assertJsonResponse(enabled);
			const headers = { origin: base, "x-learnharness-antigravity": "1" };
			const status = () => call(base, "GET", "/api/antigravity", { headers });

			const outdated = await status();
			assertJsonResponse(outdated);
			assert.deepEqual(outdated.body, {
				state: "update-required",
				version: "1.5.27",
				minimumVersion: "1.5.28",
			});
			assert.deepEqual(readInvocations(home, "agy-invocations.log"), [["--version"]]);

			writeExecutable(binary, agyScript({ version: "not-a-version" }));
			const unparseable = await status();
			assertJsonResponse(unparseable);
			assert.deepEqual(unparseable.body, {
				state: "version-unchecked",
				version: null,
				minimumVersion: "1.5.28",
			});

			writeExecutable(binary, agyScript({ version: "1.5.28", failAcp: true }));
			const discoveryFailed = await status();
			assertJsonResponse(discoveryFailed);
			assert.deepEqual(discoveryFailed.body, {
				state: "meets-minimum",
				version: "1.5.28",
				minimumVersion: "1.5.28",
				catalogError: "Could not discover Antigravity models. Check that the installed CLI is signed in, then try again.",
			});

			fs.rmSync(binary);
			const missing = await status();
			assertJsonResponse(missing);
			assert.deepEqual(missing.body, {
				state: "not-found",
				version: null,
				minimumVersion: "1.5.28",
			});

			const after = credentialDirs.map((dir) => snapshotDir(dir));
			for (let i = 0; i < before.length; i += 1) assert.deepEqual(diffSnapshots(before[i], after[i]), []);
		},
	);
});

test("GET /api/claude-code reports an enabled fake claude CLI and exposes its aliases", { skip }, async () => {
	await withCaseServer(
		"cli-claude-ok",
		{
			mutate(instance) {
				writeExecutable(path.join(instance.home, ".local", "bin", "claude"), claudeScript("2.1.259 (Claude Code)"));
				writeSyntheticCredentials(instance.home);
			},
		},
		async (server) => {
			const base = server.url;
			const home = server.instance.home;
			const credentialDirs = [".claude", ".agy", ".config/antigravity"].map((relative) => path.join(home, relative));
			const before = credentialDirs.map((dir) => snapshotDir(dir));

			const enabled = await call(base, "PUT", "/api/settings/claudeCode", { body: { enabled: true } });
			assertJsonResponse(enabled);
			assert.equal(enabled.body.settings.claudeCode.enabled, true);

			const headers = { origin: base, "x-learnharness-claude-code": "1" };
			const status = await call(base, "GET", "/api/claude-code", { headers });
			assertJsonResponse(status);
			assert.equal(status.headers.get("cache-control"), "no-store");
			assert.equal(status.headers.get("x-content-type-options"), "nosniff");
			assert.deepEqual(status.body, {
				state: "meets-minimum",
				version: "2.1.259",
				minimumVersion: "2.1.259",
			});
			assert.deepEqual(readInvocations(home, "claude-invocations.log"), [["--version"]]);

			const catalog = await getJson(base, "/api/models");
			const provider = catalog.providers.find((entry) => entry.id === "claude-code");
			assert.ok(provider, "expected the claude-code provider row");
			assert.equal(provider.keyPresent, true);
			const models = catalog.models.filter((model) => model.provider === "claude-code");
			assert.deepEqual(
				models.map((model) => model.id),
				["fable", "haiku", "opus", "sonnet"],
			);
			for (const model of models) {
				assert.equal(model.cost, null);
				assert.equal(model.contextWindow, null);
				assert.equal(model.maxTokens, null);
			}

			const after = credentialDirs.map((dir) => snapshotDir(dir));
			for (let i = 0; i < before.length; i += 1) assert.deepEqual(diffSnapshots(before[i], after[i]), []);
		},
	);
});

test("GET /api/claude-code picks the first candidate meeting the minimum and falls back to the best outdated", { skip }, async () => {
	await withCaseServer(
		"cli-claude-candidates",
		{
			mutate(instance) {
				writeExecutable(path.join(instance.home, ".local", "bin", "claude"), claudeScript("2.1.258 (Claude Code)"));
				writeExecutable(path.join(instance.home, ".claude", "local", "claude"), claudeScript("claude 2.1.260"));
				writeSyntheticCredentials(instance.home);
			},
		},
		async (server) => {
			const base = server.url;
			const home = server.instance.home;
			const first = path.join(home, ".local", "bin", "claude");
			const second = path.join(home, ".claude", "local", "claude");

			const enabled = await call(base, "PUT", "/api/settings/claudeCode", { body: { enabled: true } });
			assertJsonResponse(enabled);
			const headers = { origin: base, "x-learnharness-claude-code": "1" };
			const status = () => call(base, "GET", "/api/claude-code", { headers });

			const meets = await status();
			assertJsonResponse(meets);
			assert.deepEqual(meets.body, {
				state: "meets-minimum",
				version: "2.1.260",
				minimumVersion: "2.1.259",
			});
			assert.equal(readInvocations(home, "claude-invocations.log").length, 2);

			fs.rmSync(second);
			const outdated = await status();
			assertJsonResponse(outdated);
			assert.deepEqual(outdated.body, {
				state: "update-required",
				version: "2.1.258",
				minimumVersion: "2.1.259",
			});

			writeExecutable(second, claudeScript("garbage"));
			const stillOutdated = await status();
			assertJsonResponse(stillOutdated);
			assert.deepEqual(stillOutdated.body, outdated.body);

			fs.rmSync(first);
			const unchecked = await status();
			assertJsonResponse(unchecked);
			assert.deepEqual(unchecked.body, {
				state: "version-unchecked",
				version: null,
				minimumVersion: "2.1.259",
			});

			fs.rmSync(second);
			const missing = await status();
			assertJsonResponse(missing);
			assert.deepEqual(missing.body, {
				state: "not-found",
				version: null,
				minimumVersion: "2.1.259",
			});

			writeExecutable(first, claudeScript("2.1.250 (Claude Code)"));
			writeExecutable(second, claudeScript("2.1.258 (Claude Code)"));
			const best = await status();
			assertJsonResponse(best);
			assert.deepEqual(best.body, {
				state: "update-required",
				version: "2.1.258",
				minimumVersion: "2.1.259",
			});
		},
	);
});

test("enabled CLI probes strip the desktop capability from the child environment", { skip }, async () => {
	await withCaseServer(
		"cli-desktop-env",
		{
			desktop: true,
			mutate(instance) {
				writeExecutable(
					path.join(instance.home, ".local", "bin", "claude"),
					claudeScript("2.1.259 (Claude Code)", { logEnv: true }),
				);
				writeSyntheticCredentials(instance.home);
			},
		},
		async (server) => {
			const base = server.url;
			const home = server.instance.home;
			const desktopHeaders = { "x-learnharness-desktop": server.desktopSecret };

			const enabled = await call(base, "PUT", "/api/settings/claudeCode", {
				body: { enabled: true },
				headers: desktopHeaders,
			});
			assertJsonResponse(enabled);

			const status = await call(base, "GET", "/api/claude-code", {
				headers: {
					...desktopHeaders,
					origin: base,
					"x-learnharness-claude-code": "1",
				},
			});
			assertJsonResponse(status);
			assert.equal(status.body.state, "meets-minimum");

			const env = JSON.parse(fs.readFileSync(path.join(home, "claude-env.json"), "utf8"));
			assert.equal(env.desktopSecret, false);
			assert.equal(env.desktopServer, false);
			assert.equal(env.configDir, path.join(home, ".claude"));
		},
	);
});
