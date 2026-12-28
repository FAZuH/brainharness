import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { baseUrl, rawRequest, request } from "./lib/http.mjs";

const BASE = baseUrl();
const SPAWNED = process.env.CONTRACT_STATIC_FIXTURE === "1";
const FIXTURE_DIR = path.resolve(import.meta.dirname, "fixtures", "static");
const FIXTURE_HTML = fs.readFileSync(path.join(FIXTURE_DIR, "index.html"), "utf8");
const FIXTURE_JS = fs.readFileSync(path.join(FIXTURE_DIR, "assets", "app.js"), "utf8");
const FIXTURE_TXT = fs.readFileSync(path.join(FIXTURE_DIR, "robots.txt"), "utf8");

function extractBoot(html) {
	const match = /<script>window\.__LH_BOOT__=(.*?);<\/script>/.exec(html);
	assert.ok(match, "expected injected window.__LH_BOOT__ script");
	return JSON.parse(match[1]);
}

test("GET / serves the fixture HTML with boot injection", { skip: !SPAWNED }, async () => {
	const response = await request(`${BASE}/`);
	assert.equal(response.status, 200);
	assert.equal(response.headers.get("content-type"), "text/html; charset=utf-8");
	assert.equal(response.headers.get("cache-control"), "no-store");
	assert.equal(response.headers.get("x-content-type-options"), "nosniff");
	assert.match(response.text, /<html lang="en" class="dark" style="--background:#141414;/);
	assert.match(response.text, /<div id="contract-fixture">fixture page<\/div>/);
	assert.ok(response.text.includes("</script></head>"));
	const boot = extractBoot(response.text);
	assert.equal(boot.theme.id, "default");
	assert.equal(boot.configured, true);
	assert.equal(boot.graphRendering, true);
});

test("SPA routes fall back to index.html with fresh boot injection", { skip: !SPAWNED }, async () => {
	for (const pathname of ["/chat/abc", "/plugins/foo", "/settings"]) {
		const response = await request(`${BASE}${pathname}`);
		assert.equal(response.status, 200, pathname);
		assert.equal(response.headers.get("content-type"), "text/html; charset=utf-8");
		assert.equal(response.headers.get("cache-control"), "no-store");
		assert.match(response.text, /contract-fixture/);
		assert.equal(extractBoot(response.text).theme.id, "default");
	}
});

test("static assets are served with immutable caching and ETag revalidation", { skip: !SPAWNED }, async () => {
	const response = await request(`${BASE}/assets/app.js`);
	assert.equal(response.status, 200);
	assert.equal(response.headers.get("content-type"), "text/javascript; charset=utf-8");
	assert.equal(response.headers.get("cache-control"), "public, max-age=31536000, immutable");
	assert.equal(response.headers.get("x-content-type-options"), "nosniff");
	const etag = response.headers.get("etag");
	assert.match(etag ?? "", /^"[^"]+"$/);
	assert.equal(response.text, FIXTURE_JS);

	const again = await request(`${BASE}/assets/app.js`);
	assert.equal(again.headers.get("etag"), etag);

	const revalidated = await request(`${BASE}/assets/app.js`, {
		headers: { "if-none-match": etag },
	});
	assert.equal(revalidated.status, 304);
	assert.equal(revalidated.text, "");
	assert.equal(revalidated.headers.get("etag"), etag);
	assert.equal(revalidated.headers.get("cache-control"), "public, max-age=31536000, immutable");

	const head = await rawRequest(BASE, { method: "HEAD", path: "/assets/app.js" });
	assert.equal(head.status, 200);
	assert.equal(head.text, "");
	assert.equal(head.headers.etag, etag);
	assert.equal(head.headers["content-type"], "text/javascript; charset=utf-8");
});

test("non-asset static files use no-cache and revalidate", { skip: !SPAWNED }, async () => {
	const response = await request(`${BASE}/robots.txt`);
	assert.equal(response.status, 200);
	assert.match(response.headers.get("content-type") ?? "", /^text\/plain\b/i);
	assert.equal(response.headers.get("cache-control"), "no-cache");
	assert.equal(response.headers.get("x-content-type-options"), "nosniff");
	const etag = response.headers.get("etag");
	assert.match(etag ?? "", /^"[^"]+"$/);
	assert.equal(response.text, FIXTURE_TXT);

	const revalidated = await request(`${BASE}/robots.txt`, {
		headers: { "if-none-match": etag },
	});
	assert.equal(revalidated.status, 304);
	assert.equal(revalidated.headers.get("etag"), etag);
});

test("missing assets and extension paths return 404", { skip: !SPAWNED }, async () => {
	for (const pathname of ["/assets/missing.js", "/missing.txt"]) {
		const response = await request(`${BASE}${pathname}`);
		assert.equal(response.status, 404, pathname);
		assert.match(response.headers.get("content-type") ?? "", /^text\/plain\b/i);
		assert.equal(response.headers.get("cache-control"), "no-store");
		assert.equal(response.text, "Not Found");
	}
});

test("non-GET methods on static paths return 405", { skip: !SPAWNED }, async () => {
	const response = await request(`${BASE}/`, { method: "POST" });
	assert.equal(response.status, 405);
	assert.equal(response.headers.get("allow"), "GET, HEAD");
	assert.equal(response.text, "Method Not Allowed");
});

test("encoded traversal attempts are rejected or fall back without leaking files", { skip: !SPAWNED }, async () => {
	for (const pathname of [
		"/assets/..%2f..%2fetc%2fpasswd",
		"/..%2f..%2fetc%2fpasswd",
		"/assets/..%5c..%5cetc%5cpasswd",
	]) {
		const response = await rawRequest(BASE, { path: pathname });
		assert.equal(response.status, 400, pathname);
		assert.match(response.headers["content-type"] ?? "", /^text\/plain\b/i);
		assert.equal(response.text, "Bad Request");
	}

	const normalized = await rawRequest(BASE, { path: "/%2e%2e/%2e%2e/etc/passwd" });
	assert.equal(normalized.status, 200);
	assert.match(normalized.headers["content-type"], /^text\/html\b/);
	assert.match(normalized.text, /contract-fixture/);
	assert.equal(normalized.text.includes("root:"), false);
});

test("API paths are not served by the SPA fallback", { skip: !SPAWNED }, async () => {
	const unknown = await request(`${BASE}/api/nope`);
	assert.equal(unknown.status, 404);
	assert.equal(unknown.text, "");

	const openapi = await request(`${BASE}/openapi.json`);
	assert.equal(openapi.status, 200);
	assert.match(openapi.headers.get("content-type") ?? "", /^application\/json\b/);
	assert.equal(openapi.body.openapi, "3.1.0");
});
