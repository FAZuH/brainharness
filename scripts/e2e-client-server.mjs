#!/usr/bin/env node
/**
 * e2e-client-server.mjs — Self-contained headless Chromium E2E proof for the
 * BrainHarness client–server split in BOTH runtime modes:
 *
 *   1. Production mode (`--mode=prod`):
 *      Spawns the standalone bundled server (`LH_SERVER_ENTRY` or
 *      `dist/server/index.js`) serving the built SPA + API + SSE on one
 *      kernel-assigned free port. Verifies SSR-equivalent zero-flash theme boot
 *      (`window.__LH_BOOT__` + `<html lang="en" class="dark|light" style="...">`),
 *      `/openapi.json` (57 paths), `/api/plugins`, Settings persistence across
 *      reload, and a full live chat turn against a local fake OpenAI-compatible
 *      SSE server including reload transcript persistence.
 *
 *   2. Split dev mode (`--mode=dev`):
 *      Spawns the standalone backend (`tsx packages/server/src/index.ts`) on
 *      port A and the Vite dev server (`packages/app`) on port B proxying
 *      `/api/*`, `/openapi.json`, and `/api/events` SSE to port A. Verifies
 *      proxy forwarding (including live SSE event delivery), session creation
 *      and reload persistence, a streamed chat turn through the Vite proxy,
 *      `/api/plugins`, and zero uncaught JS errors.
 *
 * Usage:
 *   node scripts/e2e-client-server.mjs              # runs both prod and dev
 *   node scripts/e2e-client-server.mjs --mode=prod  # production mode only
 *   node scripts/e2e-client-server.mjs --mode=dev   # split dev mode only
 *
 * Environment overrides:
 *   CHROME_PATH      Path to Chromium/Chrome executable (default: /usr/bin/chromium)
 *   LH_SERVER_ENTRY  Path to built server entrypoint (default: dist/server/index.js)
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import puppeteer from "puppeteer-core";

const ROOT = path.resolve(import.meta.dirname, "..");
const DEFAULT_SERVER_ENTRY = path.join(ROOT, "dist", "server", "index.js");
const EXPECTED_OPENAPI_PATHS = 57;
const FAKE_MODEL_ID = "fake-tutor-1";
const FAKE_REPLY_CHUNKS = ["Hello ", "from the ", "fake tutor!"];
const FAKE_REPLY_TEXT = FAKE_REPLY_CHUNKS.join("");
const BOOT_TIMEOUT_MS = 45_000;
const STEP_TIMEOUT_MS = 30_000;
const POLL_MS = 250;

// ─── CLI parsing ─────────────────────────────────────────────────────────────

function parseMode(argv) {
	let mode = "both";
	for (let i = 0; i < argv.length; i += 1) {
		const arg = argv[i];
		if (arg === "--mode") {
			mode = argv[++i] ?? "";
		} else if (arg.startsWith("--mode=")) {
			mode = arg.slice("--mode=".length);
		} else if (arg === "--help" || arg === "-h") {
			console.log("Usage: node scripts/e2e-client-server.mjs [--mode=prod|dev|both]");
			process.exit(0);
		} else {
			throw new Error(`Unknown argument: ${arg}`);
		}
	}
	if (mode !== "prod" && mode !== "dev" && mode !== "both") {
		throw new Error(`Invalid --mode "${mode}" (expected prod, dev, or both)`);
	}
	return mode;
}

function resolveChromePath() {
	const chromePath = process.env.CHROME_PATH || "/usr/bin/chromium";
	if (!fs.existsSync(chromePath)) {
		throw new Error(`Chromium binary not found at ${chromePath} (set CHROME_PATH to override)`);
	}
	return chromePath;
}

function resolveLocalBin(name) {
	const binPath = path.join(ROOT, "node_modules", ".bin", name);
	if (!fs.existsSync(binPath)) {
		throw new Error(`Required local binary not found: ${binPath}`);
	}
	return binPath;
}

// ─── Low-level helpers ───────────────────────────────────────────────────────

function freePort() {
	return new Promise((resolve, reject) => {
		const srv = net.createServer();
		srv.listen(0, "127.0.0.1", () => {
			const address = srv.address();
			if (!address || typeof address === "string") {
				srv.close(() => reject(new Error("Could not resolve free TCP port")));
				return;
			}
			srv.close(() => resolve(address.port));
		});
		srv.on("error", reject);
	});
}

function sleep(ms) {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

function sanitizedEnv(overrides = {}) {
	const env = { ...process.env };
	for (const key of Object.keys(env)) {
		if (
			key.startsWith("LH_") &&
			key !== "LH_STATIC_DIR"
		) {
			delete env[key];
		}
		if (
			/(?:API_KEY|HF_TOKEN)$/.test(key) ||
			key === "OPENAI_BASE_URL"
		) {
			delete env[key];
		}
	}
	return {
		...env,
		LH_IGNORE_ENV_KEYS: "1",
		...overrides,
	};
}

function startManagedProcess(label, command, args, options = {}) {
	const tail = [];
	let tailBytes = 0;
	const keep = (chunk) => {
		for (const line of chunk.toString().split("\n")) {
			tail.push(line);
			tailBytes += line.length + 1;
		}
		while (tailBytes > 24_000 && tail.length > 2) {
			tailBytes -= tail[0].length + 1;
			tail.shift();
		}
	};

	const child = spawn(command, args, {
		...options,
		detached: process.platform !== "win32",
		stdio: ["ignore", "pipe", "pipe"],
	});

	let exited = false;
	let exitInfo = null;
	child.stdout.on("data", keep);
	child.stderr.on("data", keep);
	child.on("exit", (code, signal) => {
		exited = true;
		exitInfo = { code, signal };
	});

	const dumpTail = () => {
		console.error(`--- ${label} log tail ${"-".repeat(20)}`);
		for (const line of tail.slice(-50)) {
			if (line.trim()) console.error(`    ${line}`);
		}
	};

	const kill = async () => {
		if (exited) return;
		const signalTarget = (sig) => {
			try {
				if (process.platform !== "win32" && child.pid) {
					process.kill(-child.pid, sig);
				} else {
					child.kill(sig);
				}
			} catch {
				/* already exited */
			}
		};
		await new Promise((resolve) => {
			const timer = setTimeout(() => {
				if (!exited) signalTarget("SIGKILL");
				resolve();
			}, 3_000);
			child.once("exit", () => {
				clearTimeout(timer);
				resolve();
			});
			signalTarget("SIGTERM");
		});
	};

	return {
		child,
		isExited: () => exited,
		exitInfo: () => exitInfo,
		dumpTail,
		kill,
	};
}

function httpGetText(url) {
	return new Promise((resolve) => {
		const req = http.get(url, (res) => {
			let body = "";
			res.setEncoding("utf8");
			res.on("data", (chunk) => {
				body += chunk;
			});
			res.on("end", () => {
				resolve({
					status: res.statusCode ?? 0,
					headers: res.headers,
					body,
				});
			});
		});
		req.on("error", () => resolve({ status: 0, headers: {}, body: "" }));
		req.setTimeout(5_000, () => {
			req.destroy();
			resolve({ status: 0, headers: {}, body: "" });
		});
	});
}

async function waitForHttp200(url, proc, timeoutMs = BOOT_TIMEOUT_MS) {
	const deadline = Date.now() + timeoutMs;
	let lastStatus = 0;
	while (Date.now() < deadline) {
		if (proc?.isExited()) {
			const info = proc.exitInfo();
			throw new Error(`Process exited early (code=${info?.code}, signal=${info?.signal}) while waiting for ${url}`);
		}
		const res = await httpGetText(url);
		lastStatus = res.status;
		if (res.status === 200) return res;
		await sleep(POLL_MS);
	}
	throw new Error(`Timed out after ${timeoutMs}ms waiting for 200 from ${url} (last status: ${lastStatus})`);
}

function readJsonBody(req) {
	return new Promise((resolve, reject) => {
		const chunks = [];
		req.on("data", (chunk) => chunks.push(chunk));
		req.on("end", () => {
			try {
				resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"));
			} catch (err) {
				reject(err);
			}
		});
		req.on("error", reject);
	});
}

// ─── Fake local OpenAI-compatible SSE server ─────────────────────────────────

async function startFakeOpenAiServer() {
	const state = {
		modelDiscoveries: 0,
		chatRequests: 0,
		lastBody: null,
	};

	const server = http.createServer((req, res) => {
		void (async () => {
			const url = new URL(req.url ?? "/", "http://127.0.0.1");

			if (req.method === "GET" && url.pathname === "/v1/models") {
				state.modelDiscoveries += 1;
				res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
				res.end(
					JSON.stringify({
						object: "list",
						data: [
							{
								id: FAKE_MODEL_ID,
								object: "model",
								owned_by: "brainharness-e2e",
								context_length: 32_768,
								max_output_tokens: 4_096,
							},
						],
					}),
				);
				return;
			}

			if (req.method === "POST" && url.pathname === "/v1/chat/completions") {
				const body = await readJsonBody(req).catch(() => ({}));
				state.chatRequests += 1;
				state.lastBody = body;
				const id = `chatcmpl-e2e-${state.chatRequests}`;
				const created = Math.floor(Date.now() / 1000);
				const model = typeof body.model === "string" ? body.model : FAKE_MODEL_ID;
				const wantsStream = body.stream !== false;

				if (!wantsStream) {
					res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
					res.end(
						JSON.stringify({
							id,
							object: "chat.completion",
							created,
							model,
							choices: [
								{
									index: 0,
									message: { role: "assistant", content: FAKE_REPLY_TEXT },
									finish_reason: "stop",
								},
							],
							usage: { prompt_tokens: 16, completion_tokens: 8, total_tokens: 24 },
						}),
					);
					return;
				}

				res.writeHead(200, {
					"content-type": "text/event-stream; charset=utf-8",
					"cache-control": "no-cache, no-transform",
					connection: "keep-alive",
				});
				res.flushHeaders?.();

				const send = (payload) => {
					if (!res.writableEnded && !res.destroyed) {
						res.write(`data: ${JSON.stringify(payload)}\n\n`);
					}
				};

				for (let i = 0; i < FAKE_REPLY_CHUNKS.length; i += 1) {
					const delta = i === 0
						? { role: "assistant", content: FAKE_REPLY_CHUNKS[i] }
						: { content: FAKE_REPLY_CHUNKS[i] };
					send({
						id,
						object: "chat.completion.chunk",
						created,
						model,
						choices: [{ index: 0, delta, finish_reason: null }],
					});
					await sleep(25);
				}

				send({
					id,
					object: "chat.completion.chunk",
					created,
					model,
					choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
					usage: { prompt_tokens: 16, completion_tokens: 8, total_tokens: 24 },
				});

				if (!res.writableEnded && !res.destroyed) {
					res.write("data: [DONE]\n\n");
					res.end();
				}
				return;
			}

			res.writeHead(404, { "content-type": "application/json; charset=utf-8" });
			res.end(JSON.stringify({ error: `Unexpected fake OpenAI request: ${req.method} ${url.pathname}` }));
		})().catch((err) => {
			if (!res.headersSent) {
				res.writeHead(500, { "content-type": "application/json; charset=utf-8" });
				res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
			} else if (!res.writableEnded && !res.destroyed) {
				res.end();
			}
		});
	});

	await new Promise((resolve, reject) => {
		server.once("error", reject);
		server.listen(0, "127.0.0.1", () => {
			server.off("error", reject);
			resolve();
		});
	});
	const address = server.address();
	const port = typeof address === "object" && address ? address.port : 0;
	const baseUrl = `http://127.0.0.1:${port}/v1`;

	return {
		baseUrl,
		state,
		close: () =>
			new Promise((resolve) => {
				server.closeAllConnections?.();
				server.close(() => resolve());
			}),
	};
}

// ─── API & browser verification helpers ──────────────────────────────────────

async function configureCustomProvider(appOrigin, fakeBaseUrl) {
	const getRes = await fetch(`${appOrigin}/api/custom-provider`, {
		headers: { origin: appOrigin },
	});
	assert.equal(getRes.status, 200, `GET /api/custom-provider failed (${getRes.status})`);
	const etag = getRes.headers.get("etag");
	assert.ok(etag, "GET /api/custom-provider did not return an ETag header");

	const connectRes = await fetch(`${appOrigin}/api/custom-provider`, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			origin: appOrigin,
			"if-match": etag,
		},
		body: JSON.stringify({
			baseUrl: fakeBaseUrl,
			authMode: "keyless",
		}),
	});
	const connectText = await connectRes.text();
	assert.equal(connectRes.status, 200, `POST /api/custom-provider failed (${connectRes.status}): ${connectText}`);
	const connectJson = JSON.parse(connectText);
	assert.ok(
		Array.isArray(connectJson.models) && connectJson.models.some((m) => m.id === FAKE_MODEL_ID),
		`Expected discovered model ${FAKE_MODEL_ID}, got: ${connectText}`,
	);

	const modelCoord = { provider: "custom", id: FAKE_MODEL_ID };
	const modelsRes = await fetch(`${appOrigin}/api/settings/models`, {
		method: "PUT",
		headers: {
			"content-type": "application/json",
			origin: appOrigin,
		},
		body: JSON.stringify({
			strong: { model: modelCoord },
			cheap: { model: modelCoord },
			vision: { model: modelCoord },
		}),
	});
	const modelsText = await modelsRes.text();
	assert.equal(modelsRes.status, 200, `PUT /api/settings/models failed (${modelsRes.status}): ${modelsText}`);
}

async function verifyOpenApi(appOrigin) {
	const res = await httpGetText(`${appOrigin}/openapi.json`);
	assert.equal(res.status, 200, `GET /openapi.json returned ${res.status}`);
	const spec = JSON.parse(res.body);
	const pathCount = Object.keys(spec.paths ?? {}).length;
	assert.equal(
		pathCount,
		EXPECTED_OPENAPI_PATHS,
		`Expected /openapi.json to have ${EXPECTED_OPENAPI_PATHS} paths, got ${pathCount}`,
	);
	return pathCount;
}

async function verifyPluginsApi(appOrigin) {
	const res = await httpGetText(`${appOrigin}/api/plugins`);
	assert.equal(res.status, 200, `GET /api/plugins returned ${res.status}: ${res.body.slice(0, 300)}`);
	const data = JSON.parse(res.body);
	assert.ok(Array.isArray(data.plugins), "GET /api/plugins response missing plugins array");
	return data.plugins.length;
}

function assertThemeBootHtml(html, expectedMode = null, expectedThemeId = null) {
	assert.ok(html.includes("window.__LH_BOOT__"), "Initial HTML missing window.__LH_BOOT__");
	const htmlTagMatch = html.match(/<html\s+lang="en"\s+class="(dark|light)"\s+style="([^"]*)"/i);
	assert.ok(htmlTagMatch, `Initial HTML missing expected <html lang="en" class="(dark|light)" style="..."> tag`);
	const [, mode, style] = htmlTagMatch;
	assert.ok(style.includes("--background:"), `Initial <html> inline style missing --background variable: ${style}`);
	if (expectedMode) {
		assert.equal(mode, expectedMode, `Expected SSR theme mode "${expectedMode}", got "${mode}"`);
	}
	if (expectedThemeId) {
		assert.ok(
			html.includes(`"id":"${expectedThemeId}"`),
			`Expected window.__LH_BOOT__ to include theme id "${expectedThemeId}"`,
		);
	}
	return mode;
}

async function launchBrowser(chromePath, profileDir) {
	const browser = await puppeteer.launch({
		executablePath: chromePath,
		headless: true,
		userDataDir: profileDir,
		args: [
			"--no-sandbox",
			"--disable-setuid-sandbox",
			"--disable-dev-shm-usage",
			"--disable-background-networking",
			"--disable-sync",
			"--no-first-run",
			"--disable-default-apps",
		],
	});
	const page = await browser.newPage();
	page.setDefaultTimeout(STEP_TIMEOUT_MS);
	await page.setViewport({ width: 1280, height: 800 });

	const pageErrors = [];
	const consoleErrors = [];
	page.on("pageerror", (err) => {
		pageErrors.push(err instanceof Error ? err.stack || err.message : String(err));
	});
	page.on("console", (msg) => {
		if (msg.type() === "error") {
			consoleErrors.push(msg.text());
		}
	});

	const assertCleanErrors = (context) => {
		assert.equal(
			pageErrors.length,
			0,
			`${context}: uncaught pageerror(s):\n${pageErrors.join("\n---\n")}`,
		);
		assert.equal(
			consoleErrors.length,
			0,
			`${context}: unexpected console.error(s):\n${consoleErrors.join("\n---\n")}`,
		);
	};

	return { browser, page, pageErrors, consoleErrors, assertCleanErrors };
}

async function assertAppRendered(page, label) {
	try {
		await page.waitForFunction(
			() => {
				const root = document.getElementById("root");
				return Boolean(root && root.children.length > 0 && document.body.innerText.trim().length > 0);
			},
			{ timeout: STEP_TIMEOUT_MS },
		);
	} catch (err) {
		const snap = await page.evaluate(() => ({
			url: window.location.href,
			rootChildren: document.getElementById("root")?.children.length ?? -1,
			text: document.body.innerText.slice(0, 500),
		})).catch(() => null);
		throw new Error(`${label}: app did not render (${err instanceof Error ? err.message : String(err)}); snapshot=${JSON.stringify(snap)}`);
	}
	const bodyText = await page.evaluate(() => document.body.innerText);
	assert.ok(
		!/Unhandled Runtime Error|Something went wrong/i.test(bodyText),
		`${label}: detected error boundary text in rendered DOM`,
	);
}

async function verifySettingsPersistence(page, appOrigin, { expectSsrThemeBoot }) {
	const settingsBtn = await page.waitForSelector('[data-testid="settings-entry"]', { visible: true });
	await settingsBtn.click();
	await page.waitForSelector('[data-testid="settings-dialog"]', { visible: true });

	const appearanceNav = await page.waitForSelector('[data-testid="settings-nav-appearance"]', { visible: true });
	await appearanceNav.click();

	const latteCard = await page.waitForSelector('[data-testid="theme-card-catppuccin-latte"]', { visible: true });
	const putPromise = page.waitForResponse(
		(res) => res.url().endsWith("/api/settings/appearance") && res.request().method() === "PUT",
		{ timeout: STEP_TIMEOUT_MS },
	);
	await latteCard.click();
	const putRes = await putPromise;
	assert.equal(putRes.status(), 200, `PUT /api/settings/appearance returned ${putRes.status()}`);

	await page.waitForFunction(
		() => document.documentElement.classList.contains("light"),
		{ timeout: STEP_TIMEOUT_MS },
	);

	const closeBtn = await page.waitForSelector('[data-testid="settings-close"]', { visible: true });
	await closeBtn.click();
	await page.waitForSelector('[data-testid="settings-dialog"]', { hidden: true });

	// Reload and confirm persistence (and SSR zero-flash theme boot in prod mode).
	if (expectSsrThemeBoot) {
		const htmlRes = await httpGetText(`${appOrigin}/`);
		assert.equal(htmlRes.status, 200, `GET / after theme change returned ${htmlRes.status}`);
		assertThemeBootHtml(htmlRes.body, "light", "catppuccin-latte");
	}

	await page.reload({ waitUntil: "domcontentloaded" });
	await assertAppRendered(page, "after settings reload");
	const isLight = await page.evaluate(() => document.documentElement.classList.contains("light"));
	assert.equal(isLight, true, "Expected <html class=\"light\"> to persist after reload");

	const settingsRes = await httpGetText(`${appOrigin}/api/settings`);
	assert.equal(settingsRes.status, 200, `GET /api/settings returned ${settingsRes.status}`);
	const settingsData = JSON.parse(settingsRes.body);
	assert.equal(
		settingsData.settings?.appearance?.theme,
		"catppuccin-latte",
		"Expected appearance.theme to persist as catppuccin-latte in /api/settings",
	);
}

async function verifyChatTurnAndReload(page, appOrigin, fakeServer, label) {
	const promptText = `Teach me about recursion (${label})`;
	const beforeRequests = fakeServer.state.chatRequests;

	await page.goto(`${appOrigin}/chat/new`, { waitUntil: "domcontentloaded" });
	await assertAppRendered(page, `${label} /chat/new`);

	const editor = await page.waitForSelector('[data-testid="composer"] [data-file-path-input]', { visible: true });
	await editor.click();
	await page.keyboard.type(promptText, { delay: 5 });
	await page.keyboard.press("Enter");

	await page.waitForFunction(
		() => /^\/chat\/(?!new(?:\/|$))[^/]+/.test(window.location.pathname),
		{ timeout: STEP_TIMEOUT_MS },
	);
	const chatPath = await page.evaluate(() => window.location.pathname);
	const chatId = chatPath.replace(/^\/chat\//, "").split("/")[0];
	assert.ok(chatId && chatId !== "new", `Expected redirect to /chat/<id>, got ${chatPath}`);

	// Wait for streamed SSE reply tokens to render in the UI.
	await page.waitForFunction(
		(expected) => document.body.innerText.includes(expected),
		{ timeout: STEP_TIMEOUT_MS },
		FAKE_REPLY_TEXT,
	);
	assert.ok(
		fakeServer.state.chatRequests > beforeRequests,
		`${label}: expected fake OpenAI server to receive a /v1/chat/completions request`,
	);

	// Wait until the finished assistant message is persisted to disk before reloading.
	const persistDeadline = Date.now() + STEP_TIMEOUT_MS;
	let persisted = false;
	while (Date.now() < persistDeadline) {
		const res = await httpGetText(`${appOrigin}/api/chats/${encodeURIComponent(chatId)}`);
		if (res.status === 200) {
			const detail = JSON.parse(res.body);
			const hasReply = Array.isArray(detail.messages) && detail.messages.some((m) => {
				if (m?.role !== "assistant" || !Array.isArray(m.content)) return false;
				return m.content.some((part) => typeof part?.text === "string" && part.text.includes(FAKE_REPLY_TEXT));
			});
			if (hasReply && !detail.turnInFlight) {
				persisted = true;
				break;
			}
		}
		await sleep(POLL_MS);
	}
	assert.equal(persisted, true, `${label}: assistant reply was not persisted to GET /api/chats/${chatId}`);

	// Reload and confirm full conversation transcript persists.
	await page.reload({ waitUntil: "domcontentloaded" });
	await assertAppRendered(page, `${label} ${chatPath} after reload`);
	const reloadedText = await page.evaluate(() => document.body.innerText);
	assert.ok(reloadedText.includes(promptText), `${label}: user prompt missing after reload`);
	assert.ok(reloadedText.includes(FAKE_REPLY_TEXT), `${label}: fake tutor reply missing after reload`);

	return chatId;
}

async function verifySseProxyReceivesEvent(appOrigin) {
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(new Error("SSE proxy timed out waiting for event")), 10_000);
	let chatId = null;

	try {
		// Note: the server uses Node's res.writeHead without an eager flushHeaders()
		// on empty SSE streams, so headers arrive with the first emitted frame.
		// Open the request first (without awaiting headers), let the subscription
		// attach, then trigger a real chats-changed event through the Vite proxy.
		const ssePromise = fetch(`${appOrigin}/api/events`, {
			headers: { accept: "text/event-stream" },
			signal: controller.signal,
		});
		await sleep(300);

		const createRes = await fetch(`${appOrigin}/api/chats`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				origin: appOrigin,
			},
			body: JSON.stringify({ title: "Vite proxy SSE proof" }),
		});
		assert.equal(createRes.status, 200, `POST /api/chats through Vite proxy returned ${createRes.status}`);
		const created = await createRes.json();
		assert.ok(typeof created.id === "string" && created.id.length > 0, "POST /api/chats missing id");
		chatId = created.id;

		const res = await ssePromise;
		assert.equal(res.status, 200, `GET /api/events returned ${res.status}`);
		const ct = res.headers.get("content-type") ?? "";
		assert.ok(ct.includes("text/event-stream"), `Expected text/event-stream from /api/events, got "${ct}"`);
		assert.ok(res.body, "GET /api/events response has no body stream");

		const reader = res.body.getReader();
		const decoder = new TextDecoder();
		let buffer = "";
		while (!buffer.includes("event: chats-changed")) {
			const { value, done } = await reader.read();
			if (done) break;
			buffer += decoder.decode(value, { stream: true });
		}
		assert.ok(
			buffer.includes("event: chats-changed"),
			`Expected "event: chats-changed" through Vite /api/events proxy, got: ${JSON.stringify(buffer)}`,
		);
		await reader.cancel().catch(() => {});
		return { chatId, title: created.title };
	} finally {
		clearTimeout(timeout);
		controller.abort();
	}
}

// ─── Mode 1: Production (bundled server + SPA on one port) ───────────────────

async function runProdMode(chromePath) {
	const serverEntry = path.resolve(process.env.LH_SERVER_ENTRY || DEFAULT_SERVER_ENTRY);
	if (!fs.existsSync(serverEntry)) {
		throw new Error(
			`Production server entrypoint missing: ${serverEntry}. Build first or set LH_SERVER_ENTRY.`,
		);
	}

	const home = fs.mkdtempSync(path.join(os.tmpdir(), "lh-e2e-prod-"));
	const dataDir = path.join(home, "data");
	const authFile = path.join(home, "auth.json");
	const profileDir = path.join(home, "chrome-profile");
	fs.mkdirSync(dataDir, { recursive: true });
	fs.writeFileSync(authFile, "{}\n", "utf8");

	const port = await freePort();
	const appOrigin = `http://127.0.0.1:${port}`;
	let fakeServer = null;
	let serverProc = null;
	let session = null;
	let failed = null;

	console.log(`[e2e:prod] starting fake OpenAI provider and bundled server (${serverEntry}) on ${appOrigin}`);
	try {
		fakeServer = await startFakeOpenAiServer();
		serverProc = startManagedProcess("prod-server", process.execPath, [serverEntry], {
			cwd: path.dirname(serverEntry),
			env: sanitizedEnv({
				NODE_ENV: "production",
				PORT: String(port),
				HOSTNAME: "127.0.0.1",
				LH_DATA_DIR: dataDir,
				LH_AUTH_FILE: authFile,
			}),
		});

		const initialHtml = await waitForHttp200(`${appOrigin}/`, serverProc);
		const initialMode = assertThemeBootHtml(initialHtml.body);
		console.log(`[e2e:prod] GET / -> 200 (window.__LH_BOOT__ present, initial mode=${initialMode})`);

		const openApiPaths = await verifyOpenApi(appOrigin);
		console.log(`[e2e:prod] GET /openapi.json -> 200 (${openApiPaths} paths)`);

		const pluginCount = await verifyPluginsApi(appOrigin);
		console.log(`[e2e:prod] GET /api/plugins -> 200 (${pluginCount} plugins)`);

		session = await launchBrowser(chromePath, profileDir);
		const { page, assertCleanErrors } = session;

		await page.goto(`${appOrigin}/`, { waitUntil: "domcontentloaded" });
		await assertAppRendered(page, "prod /");
		console.log("[e2e:prod] home rendered cleanly");

		await verifySettingsPersistence(page, appOrigin, { expectSsrThemeBoot: true });
		console.log("[e2e:prod] settings persistence + SSR theme boot verified");

		await configureCustomProvider(appOrigin, fakeServer.baseUrl);
		const chatId = await verifyChatTurnAndReload(page, appOrigin, fakeServer, "prod");
		console.log(`[e2e:prod] chat turn streamed + persisted across reload (/chat/${chatId})`);

		await page.goto(`${appOrigin}/`, { waitUntil: "domcontentloaded" });
		await assertAppRendered(page, "prod / (return to graph view)");
		await verifyPluginsApi(appOrigin);
		console.log("[e2e:prod] returned to graph view and /api/plugins verified");

		assertCleanErrors("prod");
		console.log("[e2e:prod] PASS");
	} catch (err) {
		failed = err;
		if (session?.pageErrors?.length) console.error(`[e2e:prod] pageerror(s):\n${session.pageErrors.join("\n---\n")}`);
		if (session?.consoleErrors?.length) console.error(`[e2e:prod] console.error(s):\n${session.consoleErrors.join("\n---\n")}`);
		if (serverProc) serverProc.dumpTail();
	} finally {
		if (session?.browser) await session.browser.close().catch(() => {});
		if (serverProc) await serverProc.kill();
		if (fakeServer) await fakeServer.close().catch(() => {});
		fs.rmSync(home, { recursive: true, force: true });
	}

	if (failed) throw failed;
}

// ─── Mode 2: Split dev (tsx backend port A + Vite dev server port B) ─────────

async function runDevMode(chromePath) {
	const tsxBin = resolveLocalBin("tsx");
	const viteBin = resolveLocalBin("vite");

	const home = fs.mkdtempSync(path.join(os.tmpdir(), "lh-e2e-dev-"));
	const dataDir = path.join(home, "data");
	const authFile = path.join(home, "auth.json");
	const profileDir = path.join(home, "chrome-profile");
	fs.mkdirSync(dataDir, { recursive: true });
	fs.writeFileSync(authFile, "{}\n", "utf8");

	const apiPort = await freePort();
	const webPort = await freePort();
	const apiOrigin = `http://127.0.0.1:${apiPort}`;
	const webOrigin = `http://localhost:${webPort}`;
	let fakeServer = null;
	let apiProc = null;
	let viteProc = null;
	let session = null;
	let failed = null;

	console.log(`[e2e:dev] starting backend on ${apiOrigin} and Vite dev server on ${webOrigin}`);
	try {
		fakeServer = await startFakeOpenAiServer();

		apiProc = startManagedProcess(
			"dev-server",
			process.execPath,
			[tsxBin, path.join(ROOT, "packages", "server", "src", "index.ts")],
			{
				cwd: ROOT,
				env: sanitizedEnv({
					PORT: String(apiPort),
					HOSTNAME: "127.0.0.1",
					LH_DATA_DIR: dataDir,
					LH_AUTH_FILE: authFile,
				}),
			},
		);
		await waitForHttp200(`${apiOrigin}/api/boot`, apiProc);
		console.log(`[e2e:dev] backend ready at ${apiOrigin}`);

		viteProc = startManagedProcess(
			"vite-dev",
			process.execPath,
			[viteBin, "--port", String(webPort), "--strictPort"],
			{
				cwd: path.join(ROOT, "packages", "app"),
				env: sanitizedEnv({
					LH_API_URL: apiOrigin,
					LH_WEB_PORT: String(webPort),
				}),
			},
		);
		await waitForHttp200(`${webOrigin}/`, viteProc);
		await waitForHttp200(`${webOrigin}/api/boot`, viteProc);
		console.log(`[e2e:dev] Vite dev server + /api proxy ready at ${webOrigin}`);

		const openApiPaths = await verifyOpenApi(webOrigin);
		console.log(`[e2e:dev] proxied GET /openapi.json -> 200 (${openApiPaths} paths)`);

		const { chatId: seededChatId } = await verifySseProxyReceivesEvent(webOrigin);
		console.log(`[e2e:dev] proxied SSE /api/events delivered live event (chat=${seededChatId})`);

		const pluginCount = await verifyPluginsApi(webOrigin);
		console.log(`[e2e:dev] proxied GET /api/plugins -> 200 (${pluginCount} plugins)`);

		await configureCustomProvider(webOrigin, fakeServer.baseUrl);

		session = await launchBrowser(chromePath, profileDir);
		const { page, assertCleanErrors } = session;

		await page.goto(`${webOrigin}/`, { waitUntil: "domcontentloaded" });
		await assertAppRendered(page, "dev /");
		console.log("[e2e:dev] home rendered cleanly through Vite");

		// Open the session created through the Vite proxy and verify reload persistence.
		await page.goto(`${webOrigin}/chat/${encodeURIComponent(seededChatId)}`, { waitUntil: "domcontentloaded" });
		await assertAppRendered(page, `dev /chat/${seededChatId}`);
		const seededDetailRes = await httpGetText(`${webOrigin}/api/chats/${encodeURIComponent(seededChatId)}`);
		assert.equal(seededDetailRes.status, 200, `GET /api/chats/${seededChatId} returned ${seededDetailRes.status}`);
		await page.reload({ waitUntil: "domcontentloaded" });
		await assertAppRendered(page, `dev /chat/${seededChatId} after reload`);
		const seededDetailAfterRes = await httpGetText(`${webOrigin}/api/chats/${encodeURIComponent(seededChatId)}`);
		assert.equal(
			seededDetailAfterRes.status,
			200,
			`GET /api/chats/${seededChatId} after reload returned ${seededDetailAfterRes.status}`,
		);
		console.log(`[e2e:dev] proxied session /chat/${seededChatId} loaded and persisted across reload`);

		// Full live turn streaming through Vite proxy + reload persistence.
		const streamedChatId = await verifyChatTurnAndReload(page, webOrigin, fakeServer, "dev");
		console.log(`[e2e:dev] chat turn streamed through Vite proxy + persisted across reload (/chat/${streamedChatId})`);

		assertCleanErrors("dev");
		console.log("[e2e:dev] PASS");
	} catch (err) {
		failed = err;
		if (session?.pageErrors?.length) console.error(`[e2e:dev] pageerror(s):\n${session.pageErrors.join("\n---\n")}`);
		if (session?.consoleErrors?.length) console.error(`[e2e:dev] console.error(s):\n${session.consoleErrors.join("\n---\n")}`);
		if (apiProc) apiProc.dumpTail();
		if (viteProc) viteProc.dumpTail();
	} finally {
		if (session?.browser) await session.browser.close().catch(() => {});
		if (viteProc) await viteProc.kill();
		if (apiProc) await apiProc.kill();
		if (fakeServer) await fakeServer.close().catch(() => {});
		fs.rmSync(home, { recursive: true, force: true });
	}

	if (failed) throw failed;
}

// ─── Main ────────────────────────────────────────────────────────────────────

async function main() {
	const mode = parseMode(process.argv.slice(2));
	const chromePath = resolveChromePath();
	console.log(`[e2e] mode=${mode}, chromium=${chromePath}`);

	if (mode === "prod" || mode === "both") {
		await runProdMode(chromePath);
	}
	if (mode === "dev" || mode === "both") {
		await runDevMode(chromePath);
	}
	console.log(`[e2e] ALL CHECKS PASSED (mode=${mode})`);
}

main().catch((err) => {
	console.error(`[e2e] FAIL: ${err instanceof Error ? err.stack || err.message : String(err)}`);
	process.exitCode = 1;
});
