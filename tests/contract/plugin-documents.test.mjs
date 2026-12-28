import assert from "node:assert/strict";
import { test } from "node:test";
import { baseUrl, request } from "./lib/http.mjs";
import { assertJsonResponse } from "./lib/normalize.mjs";

const BASE = baseUrl();
const DESKTOP = process.env.CONTRACT_DESKTOP_BASE_URL;
const DESKTOP_SECRET = process.env.CONTRACT_DESKTOP_SECRET;
const CROSS_SITE_REFUSAL = "Cross-site requests to the LearnHarness API are not allowed.";
const DESKTOP_REFUSAL = "Desktop API access requires the trusted LearnHarness window.";
const DOC_PATH = "/api/plugins/nope/documents/markdown";

test("plugin document route answers OPTIONS and rejects unsupported methods", async () => {
	const options = await request(`${BASE}${DOC_PATH}`, { method: "OPTIONS" });
	assert.equal(options.status, 204);
	assert.equal(options.headers.get("allow"), "OPTIONS, POST");
	assert.equal(options.text, "");

	for (const method of ["GET", "HEAD", "PUT", "PATCH", "DELETE"]) {
		const response = await request(`${BASE}${DOC_PATH}`, { method });
		assert.equal(response.status, 405, method);
		assert.equal(response.text, "", method);
		assert.equal(response.headers.get("content-type"), null, method);
	}
});

test("plugin document POST reaches the handler and returns a JSON error for an unknown plugin", async () => {
	const response = await request(`${BASE}${DOC_PATH}`, {
		method: "POST",
		headers: { "content-type": "multipart/form-data; boundary=x" },
		body: "x",
	});
	assertJsonResponse(response, 404);
	assert.equal(typeof response.body.error, "string");
	assert.ok(response.body.error.length > 0);
});

test(
	"plugin document route refuses cross-site writes in browser mode",
	{ skip: process.env.CONTRACT_STATIC_FIXTURE !== "1" },
	async () => {
		const response = await request(`${BASE}${DOC_PATH}`, {
			method: "POST",
			headers: {
				origin: "https://evil.example",
				"sec-fetch-site": "cross-site",
				"content-type": "multipart/form-data; boundary=x",
			},
			body: "x",
		});
		assertJsonResponse(response, 403);
		assert.deepEqual(response.body, { error: CROSS_SITE_REFUSAL });
	},
);

test("plugin document route requires the trusted-window header in desktop mode", { skip: !DESKTOP }, async () => {
	const refused = [
		{ method: "OPTIONS" },
		{ method: "GET" },
		{ method: "POST", headers: { "content-type": "multipart/form-data; boundary=x" }, body: "x" },
	];
	for (const entry of refused) {
		const response = await request(`${DESKTOP}${DOC_PATH}`, entry);
		assertJsonResponse(response, 403);
		assert.deepEqual(response.body, { error: DESKTOP_REFUSAL });
	}

	const headers = { "x-learnharness-desktop": DESKTOP_SECRET };
	const options = await request(`${DESKTOP}${DOC_PATH}`, { method: "OPTIONS", headers });
	assert.equal(options.status, 204);
	assert.equal(options.headers.get("allow"), "OPTIONS, POST");

	const post = await request(`${DESKTOP}${DOC_PATH}`, {
		method: "POST",
		headers: { ...headers, "content-type": "multipart/form-data; boundary=x" },
		body: "x",
	});
	assertJsonResponse(post, 404);
	assert.equal(typeof post.body.error, "string");
});
