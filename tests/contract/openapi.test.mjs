import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { baseUrl, request } from "./lib/http.mjs";
import { assertJsonResponse } from "./lib/normalize.mjs";

const BASE = baseUrl();
const SNAPSHOT = path.resolve(import.meta.dirname, "openapi.json");
const BLOOD = process.env.CONTRACT_SERVER_KIND === "blood";

// Dropped features (spec: plugins group and local STT). On Blood these paths
// may disappear from /openapi.json; if a path is still present it must match
// the frozen operation exactly. The parakeet engine is not represented in the
// document (the transcribe engine is a free string path parameter), so it
// needs no schema allowance.
const ALLOWED_DROPPED_PATHS = [
	"/api/plugins",
	"/api/plugins/{id}",
	"/api/plugins/{id}/assets/*",
	"/api/plugins/{id}/call",
	"/api/plugins/{id}/documents/markdown",
	"/api/plugin-catalog",
	"/api/plugin-catalog/{id}",
	"/api/plugin-catalog/{id}/image",
	"/api/plugin-catalog/{id}/update",
	"/api/stt/local",
	"/api/stt/local/model",
];

const METHODS = new Set(["get", "post", "put", "patch", "delete", "head", "options"]);

function sortKeys(value) {
	if (Array.isArray(value)) return value.map(sortKeys);
	if (value && typeof value === "object") {
		return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortKeys(value[key])]));
	}
	return value;
}

function countOperations(document) {
	let count = 0;
	for (const item of Object.values(document.paths ?? {})) {
		for (const method of Object.keys(item)) if (METHODS.has(method)) count++;
	}
	return count;
}

function short(value) {
	const text = JSON.stringify(value);
	return text === undefined ? "undefined" : text.length > 160 ? `${text.slice(0, 157)}...` : text;
}

function kindOf(value) {
	if (value === null) return "null";
	if (Array.isArray(value)) return "array";
	return typeof value;
}

function diffJson(expected, actual, pointer = "", out = [], limit = 25) {
	if (out.length >= limit) return out;
	if (Object.is(expected, actual)) return out;
	const expectedKind = kindOf(expected);
	const actualKind = kindOf(actual);
	if (expectedKind !== actualKind) {
		out.push(`${pointer || "/"}: expected ${expectedKind} ${short(expected)}, got ${actualKind} ${short(actual)}`);
		return out;
	}
	if (expectedKind === "array") {
		if (expected.length !== actual.length) {
			out.push(`${pointer || "/"}: expected array length ${expected.length}, got ${actual.length}`);
		}
		for (let i = 0; i < Math.min(expected.length, actual.length) && out.length < limit; i++) {
			diffJson(expected[i], actual[i], `${pointer}/${i}`, out, limit);
		}
		return out;
	}
	if (expectedKind === "object") {
		const keys = [...new Set([...Object.keys(expected), ...Object.keys(actual)])].sort();
		for (const key of keys) {
			if (out.length >= limit) break;
			const next = `${pointer}/${key}`;
			if (!(key in expected)) out.push(`${next}: unexpected ${short(actual[key])}`);
			else if (!(key in actual)) out.push(`${next}: missing (expected ${short(expected[key])})`);
			else diffJson(expected[key], actual[key], next, out, limit);
		}
		return out;
	}
	out.push(`${pointer || "/"}: expected ${short(expected)}, got ${short(actual)}`);
	return out;
}

test("frozen openapi snapshot has 57 paths and 83 operations", () => {
	const snapshot = JSON.parse(fs.readFileSync(SNAPSHOT, "utf8"));
	assert.equal(Object.keys(snapshot.paths).length, 57);
	assert.equal(countOperations(snapshot), 83);
	assert.equal(snapshot.openapi, "3.1.0");
	assert.equal(snapshot.info.version, "0.9.3");
});

test("GET /openapi.json matches the frozen snapshot", async () => {
	const response = await request(`${BASE}/openapi.json`);
	assertJsonResponse(response);
	const live = sortKeys(response.body);
	const snapshot = JSON.parse(fs.readFileSync(SNAPSHOT, "utf8"));

	const expected = structuredClone(snapshot);
	const liveForCompare = structuredClone(live);
	const allowedPresent = [];
	if (BLOOD) {
		for (const pathname of ALLOWED_DROPPED_PATHS) {
			delete expected.paths[pathname];
			if (pathname in liveForCompare.paths) {
				allowedPresent.push(pathname);
				delete liveForCompare.paths[pathname];
			}
		}
	}

	const diffs = [];
	const expectedRest = { ...expected };
	const liveRest = { ...liveForCompare };
	delete expectedRest.paths;
	delete liveRest.paths;
	diffJson(expectedRest, liveRest, "", diffs);

	const pathNames = [...new Set([...Object.keys(expected.paths), ...Object.keys(liveForCompare.paths)])].sort();
	for (const pathname of pathNames) {
		if (!(pathname in expected.paths)) {
			diffs.push(`/paths${pathname}: unexpected path`);
			continue;
		}
		if (!(pathname in liveForCompare.paths)) {
			diffs.push(`/paths${pathname}: missing path`);
			continue;
		}
		diffJson(expected.paths[pathname], liveForCompare.paths[pathname], `/paths${pathname}`, diffs);
	}

	// A dropped path that Blood still serves must keep the frozen operation.
	for (const pathname of allowedPresent) {
		diffJson(snapshot.paths[pathname], live.paths[pathname], `/paths${pathname}`, diffs);
	}

	assert.deepEqual(diffs, [], "live /openapi.json differs from tests/contract/openapi.json");

	const expectedPaths = Object.keys(expected.paths).length + allowedPresent.length;
	const expectedOperations = countOperations(expected) + allowedPresent.reduce(
		(sum, pathname) => sum + Object.keys(snapshot.paths[pathname]).filter((key) => METHODS.has(key)).length,
		0,
	);
	assert.equal(Object.keys(live.paths).length, expectedPaths);
	assert.equal(countOperations(live), expectedOperations);
	if (!BLOOD) {
		assert.equal(Object.keys(live.paths).length, 57);
		assert.equal(countOperations(live), 83);
	}
});
