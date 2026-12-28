import assert from "node:assert/strict";

export function normalizeEtag(value) {
	return typeof value === "string" && /^"[^"]+"$/.test(value) ? '"<etag>"' : value;
}

export function normalizeIsoTimestamp(value) {
	return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
		? "<iso-timestamp>"
		: value;
}

export function normalizeId(value) {
	return typeof value === "string" && /^(chat|msg|job|n|arg|src|folder)_[A-Za-z0-9_]+$/.test(value)
		? "<id>"
		: value;
}

export function normalizeGraphRevision(value) {
	return typeof value === "number" ? "<graph-revision>" : value;
}

export function assertKeys(object, keys) {
	assert.ok(object !== null && typeof object === "object" && !Array.isArray(object), "expected an object");
	assert.deepEqual(Object.keys(object).sort(), [...keys].sort());
}

function header(response, name) {
	if (typeof response.headers.get === "function") return response.headers.get(name);
	return response.headers[name.toLowerCase()] ?? null;
}

export function assertJsonResponse(response, status = 200) {
	assert.equal(response.status, status);
	assert.match(header(response, "content-type") ?? "", /^application\/json\b/);
}

export function assertClose(actual, expected, epsilon = 1e-9) {
	assert.equal(typeof actual, "number");
	assert.ok(
		Math.abs(actual - expected) <= epsilon,
		`expected ${actual} to be within ${epsilon} of ${expected}`,
	);
}
