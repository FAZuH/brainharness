import assert from "node:assert/strict";
import { test } from "node:test";
import { baseUrl, rawRequest, request } from "./lib/http.mjs";
import { assertJsonResponse } from "./lib/normalize.mjs";

const BASE = baseUrl();
const SPAWNED = process.env.CONTRACT_STATIC_FIXTURE === "1";
const DESKTOP = process.env.CONTRACT_DESKTOP_BASE_URL;
const DESKTOP_SECRET = process.env.CONTRACT_DESKTOP_SECRET;

const HOST_REFUSAL =
	"This host name is not allowed. Use localhost or an IP address, or add the name to LH_ALLOWED_HOSTS.";
const CROSS_SITE_REFUSAL = "Cross-site requests to the LearnHarness API are not allowed.";
const DESKTOP_REFUSAL = "Desktop API access requires the trusted LearnHarness window.";

test("browser mode rejects a disallowed Host on API paths", { skip: !SPAWNED }, async () => {
	const refused = await rawRequest(BASE, { path: "/api/boot", headers: { Host: "evil.example" } });
	assertJsonResponse(refused, 403);
	assert.equal(refused.headers["cache-control"], "no-store");
	assert.deepEqual(refused.body, { error: HOST_REFUSAL });

	const allowed = await rawRequest(BASE, {
		path: "/api/boot",
		headers: { Host: "contract-allowed.example" },
	});
	assertJsonResponse(allowed, 200);
	assert.equal(allowed.body.theme.id, "default");

	const localhost = await rawRequest(BASE, {
		path: "/api/boot",
		headers: { Host: `localhost:${new URL(BASE).port}` },
	});
	assertJsonResponse(localhost, 200);
});

test("browser mode does not apply the Host check to static paths", { skip: !SPAWNED }, async () => {
	const response = await rawRequest(BASE, { path: "/", headers: { Host: "evil.example" } });
	assert.equal(response.status, 200);
	assert.match(response.headers["content-type"], /^text\/html\b/);
	assert.match(response.text, /contract-fixture/);
});

test("browser mode does not apply the Host check to /openapi.json", { skip: !SPAWNED }, async () => {
	const response = await rawRequest(BASE, { path: "/openapi.json", headers: { Host: "evil.example" } });
	assertJsonResponse(response, 200);
	assert.equal(response.body.openapi, "3.1.0");
});

test("browser mode allows cross-site reads", { skip: !SPAWNED }, async () => {
	const response = await request(`${BASE}/api/boot`, {
		headers: { origin: "https://evil.example", "sec-fetch-site": "cross-site" },
	});
	assertJsonResponse(response, 200);
	assert.equal(response.body.theme.id, "default");
});

test("browser mode refuses cross-site writes", { skip: !SPAWNED }, async () => {
	const cases = [
		{ origin: "https://evil.example", "sec-fetch-site": "cross-site" },
		{ "sec-fetch-site": "cross-site" },
		{ origin: "https://evil.example" },
		{ origin: `http://localhost:${new URL(BASE).port}`, "sec-fetch-site": "same-origin" },
	];
	for (const headers of cases) {
		const response = await request(`${BASE}/api/chats`, {
			method: "POST",
			headers: { ...headers, "content-type": "application/json" },
			body: "{}",
		});
		assertJsonResponse(response, 403);
		assert.equal(response.headers.get("cache-control"), "no-store");
		assert.deepEqual(response.body, { error: CROSS_SITE_REFUSAL });
	}
});

test("browser mode refuses cross-site writes before reading the body", { skip: !SPAWNED }, async () => {
	const response = await rawRequest(BASE, {
		method: "POST",
		path: "/api/chats",
		headers: {
			origin: "https://evil.example",
			"sec-fetch-site": "cross-site",
			"content-type": "application/json",
			"content-length": "1000000",
		},
		body: "{",
		end: false,
		timeoutMs: 2000,
	});
	assertJsonResponse(response, 403);
	assert.deepEqual(response.body, { error: CROSS_SITE_REFUSAL });
});

test("browser mode lets same-origin and non-browser writes reach the handler", { skip: !SPAWNED }, async () => {
	const sameOrigin = await request(`${BASE}/api/chats`, {
		method: "POST",
		headers: {
			origin: BASE,
			"sec-fetch-site": "same-origin",
			"content-type": "application/json",
		},
		body: JSON.stringify({ kind: "bogus" }),
	});
	assertJsonResponse(sameOrigin, 400);
	assert.deepEqual(sameOrigin.body, {
		error: "Unknown or unavailable session kind",
		code: "session-kind-unavailable",
	});

	const nonBrowser = await request(`${BASE}/api/chats`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ kind: "bogus" }),
	});
	assertJsonResponse(nonBrowser, 400);
	assert.deepEqual(nonBrowser.body, {
		error: "Unknown or unavailable session kind",
		code: "session-kind-unavailable",
	});
});

test("desktop mode requires the trusted-window header on every API method", { skip: !DESKTOP }, async () => {
	const headers = { "x-learnharness-desktop": DESKTOP_SECRET };
	const refusedCases = [
		{ method: "GET", path: "/api/boot" },
		{ method: "GET", path: "/api/boot", headers: { "x-learnharness-desktop": "wrong" } },
		{ method: "GET", path: "/api/boot", headers: { "x-learnharness-desktop": "a".repeat(63) } },
		{ method: "POST", path: "/api/chats", headers: { "content-type": "application/json" }, body: "{}" },
		{ method: "PUT", path: "/api/chats" },
		{ method: "PATCH", path: "/api/chats" },
		{ method: "DELETE", path: "/api/chats" },
		{ method: "OPTIONS", path: "/api/boot" },
		{ method: "HEAD", path: "/api/boot" },
		{ method: "GET", path: "/api" },
		{ method: "GET", path: "/api/" },
	];
	for (const entry of refusedCases) {
		const response = await rawRequest(DESKTOP, entry);
		assert.equal(response.status, 403, `${entry.method} ${entry.path}`);
		assert.equal(response.headers["cache-control"], "no-store");
		assert.equal(response.headers["content-type"], "application/json");
		if (entry.method !== "HEAD") {
			assert.deepEqual(response.body, { error: DESKTOP_REFUSAL });
		} else {
			assert.equal(response.text, "");
		}
	}

	const authorized = await rawRequest(DESKTOP, { path: "/api/boot", headers });
	assertJsonResponse(authorized, 200);
	assert.equal(authorized.body.theme.id, "default");

	const settings = await rawRequest(DESKTOP, { path: "/api/settings", headers });
	assertJsonResponse(settings, 200);
	assert.equal(settings.body.settings.version, 1);
});

test("desktop mode refuses before reading the request body", { skip: !DESKTOP }, async () => {
	const started = Date.now();
	const response = await rawRequest(DESKTOP, {
		method: "POST",
		path: "/api/chats",
		headers: { "content-type": "application/json", "content-length": "1000000" },
		body: "{",
		end: false,
		timeoutMs: 2000,
	});
	assertJsonResponse(response, 403);
	assert.deepEqual(response.body, { error: DESKTOP_REFUSAL });
	assert.ok(Date.now() - started < 2000);
});

test("desktop mode leaves non-API paths unguarded", { skip: !DESKTOP }, async () => {
	const root = await rawRequest(DESKTOP, { path: "/" });
	assert.equal(root.status, 200);
	assert.match(root.headers["content-type"], /^text\/html\b/);
	assert.match(root.text, /contract-fixture/);

	const openapi = await rawRequest(DESKTOP, { path: "/openapi.json" });
	assertJsonResponse(openapi, 200);
	assert.equal(openapi.body.openapi, "3.1.0");
});

test("desktop mode does not apply browser Host or cross-site checks", { skip: !DESKTOP }, async () => {
	const headers = { "x-learnharness-desktop": DESKTOP_SECRET };
	const host = await rawRequest(DESKTOP, {
		path: "/api/boot",
		headers: { ...headers, Host: "evil.example" },
	});
	assertJsonResponse(host, 200);

	const crossSite = await rawRequest(DESKTOP, {
		method: "POST",
		path: "/api/chats",
		headers: {
			...headers,
			origin: "https://evil.example",
			"sec-fetch-site": "cross-site",
			"content-type": "application/json",
		},
		body: JSON.stringify({ kind: "bogus" }),
	});
	assertJsonResponse(crossSite, 400);
	assert.deepEqual(crossSite.body, {
		error: "Unknown or unavailable session kind",
		code: "session-kind-unavailable",
	});
});
