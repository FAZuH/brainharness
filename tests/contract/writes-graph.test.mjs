import assert from "node:assert/strict";
import { test } from "node:test";
import { withCaseServer } from "./lib/env.mjs";
import { call, getJson } from "./lib/http.mjs";
import { assertJsonResponse, assertKeys } from "./lib/normalize.mjs";

const SPAWNED = process.env.CONTRACT_SPAWNED === "1";
const skip = !SPAWNED;

const GOLDEN_NODE = "n_465398b5356a";
const GOLDEN_NOTE = "src_d29e7ef2599a";

test("PUT /api/graph/positions persists known node positions and drops unknown ids", { skip }, async () => {
	await withCaseServer("graph-positions", {}, async (server) => {
		const base = server.url;

		const before = await call(base, "GET", "/api/graph");
		assertJsonResponse(before);
		const payload = {};
		for (const node of before.body.nodes) {
			payload[node.id] = before.body.positions[node.id] ?? { x: 0, y: 0 };
		}
		payload[GOLDEN_NODE] = { x: 1, y: 2 };
		payload.nope = { x: 1, y: 2 };

		const saved = await call(base, "PUT", "/api/graph/positions", { body: payload });
		assertJsonResponse(saved);
		assert.deepEqual(saved.body.positions[GOLDEN_NODE], { x: 1, y: 2 });
		assert.equal("nope" in saved.body.positions, false);

		const graph = await call(base, "GET", "/api/graph");
		assertJsonResponse(graph);
		assert.deepEqual(graph.body.positions[GOLDEN_NODE], { x: 1, y: 2 });
		assert.equal("nope" in graph.body.positions, false);

		const malformed = await call(base, "PUT", "/api/graph/positions", {
			body: "{bad",
			raw: true,
			headers: { "content-type": "application/json" },
		});
		assertJsonResponse(malformed, 400);
		assert.deepEqual(malformed.body, { error: "invalid JSON body" });
		assert.deepEqual((await getJson(base, "/api/graph")).positions, graph.body.positions);
	});
});

test("PUT /api/graph/render-settings sanitizes and persists render settings", { skip }, async () => {
	await withCaseServer("graph-render", {}, async (server) => {
		const base = server.url;

		const legacy = await call(base, "PUT", "/api/graph/render-settings", { body: { nodeSize: 10 } });
		assertJsonResponse(legacy);
		assertKeys(legacy.body, [
			"sizeUnits",
			"nodeSize",
			"edgeWidth",
			"arrowLength",
			"labelZoom",
			"labelSize",
			"clusterLabels",
			"clusterLabelSize",
			"regions",
			"physics",
		]);
		assert.equal(legacy.body.sizeUnits, "world");
		assert.equal(legacy.body.nodeSize, 2);
		assertKeys(legacy.body.regions, ["dilation", "blur", "bitmap", "edgeAlpha", "enabled"]);
		assertKeys(legacy.body.physics, [
			"chargeStrength",
			"linkStrength",
			"linkDistance",
			"gravity",
			"clusterPull",
			"velocityDecay",
			"depthMode",
			"depthStrength",
			"depthSpacing",
			"depthBaseRadius",
		]);

		const snapped = await call(base, "PUT", "/api/graph/render-settings", {
			body: { sizeUnits: "world", nodeSize: 10 },
		});
		assertJsonResponse(snapped);
		assert.equal(snapped.body.nodeSize, 8);

		const fetched = await call(base, "GET", "/api/graph/render-settings");
		assertJsonResponse(fetched);
		assert.deepEqual(fetched.body, snapped.body);

		const malformed = await call(base, "PUT", "/api/graph/render-settings", {
			body: "{bad",
			raw: true,
			headers: { "content-type": "application/json" },
		});
		assertJsonResponse(malformed, 400);
		assert.deepEqual(malformed.body, { error: "invalid JSON body" });
		assert.deepEqual(await getJson(base, "/api/graph/render-settings"), snapped.body);
	});
});

test("POST /api/graph/sources organizes sources with folders", { skip }, async () => {
	await withCaseServer("graph-sources", {}, async (server) => {
		const base = server.url;

		const sourcesBeforeInvalid = await getJson(base, "/api/graph/sources");

		const missingParent = await call(base, "POST", "/api/graph/sources", {
			body: { action: "create-folder", name: "Folder A" },
		});
		assertJsonResponse(missingParent, 400);
		assert.deepEqual(missingParent.body, { error: "Invalid parent folder." });

		const unknownAction = await call(base, "POST", "/api/graph/sources", { body: { action: "bogus" } });
		assertJsonResponse(unknownAction, 400);
		assert.deepEqual(unknownAction.body, { error: "Unknown source organization action." });

		const malformed = await call(base, "POST", "/api/graph/sources", {
			body: "{bad",
			raw: true,
			headers: { "content-type": "application/json" },
		});
		assertJsonResponse(malformed, 400);
		assert.deepEqual(malformed.body, { error: "Could not read source organization action." });

		assert.deepEqual(await getJson(base, "/api/graph/sources"), sourcesBeforeInvalid);

		const created = await call(base, "POST", "/api/graph/sources", {
			body: { action: "create-folder", name: "Folder A", parentId: null },
		});
		assertJsonResponse(created);
		assertKeys(created.body, ["organization", "sources", "createdFolderId"]);
		assert.match(created.body.createdFolderId, /^folder_/);
		assert.equal(created.body.organization.version, 1);
		assert.equal(created.body.sources.length, 11);
		const folder = created.body.organization.folders.find((entry) => entry.id === created.body.createdFolderId);
		assert.ok(folder);
		assert.equal(folder.name, "Folder A");
		assert.equal(folder.parentId, null);
		assert.equal(typeof folder.createdAt, "string");
		const folderId = created.body.createdFolderId;

		const renamedFolder = await call(base, "POST", "/api/graph/sources", {
			body: { action: "rename-folder", id: folderId, name: "Folder B" },
		});
		assertJsonResponse(renamedFolder);
		assertKeys(renamedFolder.body, ["organization", "sources"]);
		assert.equal(renamedFolder.body.organization.folders.find((entry) => entry.id === folderId).name, "Folder B");

		const renamedSource = await call(base, "POST", "/api/graph/sources", {
			body: { action: "rename-source", id: GOLDEN_NOTE, name: "Renamed notes" },
		});
		assertJsonResponse(renamedSource);
		assert.deepEqual(renamedSource.body.organization.placements[GOLDEN_NOTE], {
			folderId: null,
			name: "Renamed notes",
		});

		const movedSource = await call(base, "POST", "/api/graph/sources", {
			body: { action: "move", kind: "source", id: GOLDEN_NOTE, parentId: folderId },
		});
		assertJsonResponse(movedSource);
		assert.deepEqual(movedSource.body.organization.placements[GOLDEN_NOTE], {
			folderId,
			name: "Renamed notes",
		});

		const movedFolder = await call(base, "POST", "/api/graph/sources", {
			body: { action: "move", kind: "folder", id: folderId, parentId: null },
		});
		assertJsonResponse(movedFolder);
		assert.equal(movedFolder.body.organization.folders.find((entry) => entry.id === folderId).parentId, null);

		const sourcesBeforeNonEmpty = await getJson(base, "/api/graph/sources");
		const nonEmpty = await call(base, "POST", "/api/graph/sources", {
			body: { action: "delete-folder", id: folderId },
		});
		assertJsonResponse(nonEmpty, 400);
		assert.deepEqual(nonEmpty.body, {
			error: "Only empty folders can be removed. Move their entries out first.",
		});
		assert.deepEqual(await getJson(base, "/api/graph/sources"), sourcesBeforeNonEmpty);

		const movedOut = await call(base, "POST", "/api/graph/sources", {
			body: { action: "move", kind: "source", id: GOLDEN_NOTE, parentId: null },
		});
		assertJsonResponse(movedOut);
		assert.deepEqual(movedOut.body.organization.placements[GOLDEN_NOTE], {
			folderId: null,
			name: "Renamed notes",
		});

		const deletedFolder = await call(base, "POST", "/api/graph/sources", {
			body: { action: "delete-folder", id: folderId },
		});
		assertJsonResponse(deletedFolder);
		assert.equal(deletedFolder.body.organization.folders.some((entry) => entry.id === folderId), false);

		const fetched = await call(base, "GET", "/api/graph/sources");
		assertJsonResponse(fetched);
		assert.deepEqual(fetched.body, deletedFolder.body);
	});
});

test("DELETE /api/graph/sources/folders/:id requires the reviewed scope", { skip }, async () => {
	await withCaseServer("graph-delete-folder", {}, async (server) => {
		const base = server.url;
		const created = await call(base, "POST", "/api/graph/sources", {
			body: { action: "create-folder", name: "Folder C", parentId: null },
		});
		assertJsonResponse(created);
		const folderId = created.body.createdFolderId;

		const sourcesBeforeRefusals = await getJson(base, "/api/graph/sources");

		const missingScope = await call(base, "DELETE", "/api/graph/sources/folders/nope?mode=preserve", {
			body: {},
		});
		assertJsonResponse(missingScope, 400);
		assert.deepEqual(missingScope.body, {
			error: "A folder deletion must include the reviewed scope.",
			code: "bad_folder_scope",
		});

		const unknownFolder = await call(base, "DELETE", "/api/graph/sources/folders/nope?mode=preserve", {
			body: { parentId: null, folderIds: ["nope"], chatIds: [], noteIds: [] },
		});
		assertJsonResponse(unknownFolder, 404);
		assert.deepEqual(unknownFolder.body, {
			error: "This folder no longer exists.",
			code: "not_found",
		});

		assert.deepEqual(await getJson(base, "/api/graph/sources"), sourcesBeforeRefusals);

		const deleted = await call(base, "DELETE", `/api/graph/sources/folders/${folderId}?mode=preserve`, {
			body: { parentId: null, folderIds: [folderId], chatIds: [], noteIds: [] },
		});
		assertJsonResponse(deleted);
		assertKeys(deleted.body, ["ok", "organization", "sources", "graphRevision", "deletedChatIds", "report"]);
		assert.equal(deleted.body.ok, true);
		assert.equal(deleted.body.organization.folders.some((entry) => entry.id === folderId), false);
		assert.equal(typeof deleted.body.graphRevision, "number");
		assert.deepEqual(deleted.body.deletedChatIds, []);
		assert.deepEqual(deleted.body.report, { graph: "completed", chats: [] });

		const fetched = await call(base, "GET", "/api/graph/sources");
		assertJsonResponse(fetched);
		assert.equal(fetched.body.organization.folders.some((entry) => entry.id === folderId), false);
	});
});

test("DELETE /api/graph/nodes/:id removes a node and reports stats", { skip }, async () => {
	await withCaseServer("graph-delete-node", {}, async (server) => {
		const base = server.url;

		const graphBefore = await getJson(base, "/api/graph");
		const missing = await call(base, "DELETE", "/api/graph/nodes/nope");
		assertJsonResponse(missing, 404);
		assert.deepEqual(missing.body, { error: "No such node", code: "not_found" });
		assert.deepEqual(await getJson(base, "/api/graph"), graphBefore);

		const deleted = await call(base, "DELETE", `/api/graph/nodes/${GOLDEN_NODE}`);
		assertJsonResponse(deleted);
		assertKeys(deleted.body, ["stats", "graphRevision"]);
		assertKeys(deleted.body.stats, ["chainsRemoved"]);
		assert.equal(deleted.body.stats.chainsRemoved, 8);
		assert.equal(typeof deleted.body.graphRevision, "number");

		const graph = await call(base, "GET", "/api/graph");
		assertJsonResponse(graph);
		assert.equal(graph.body.nodes.some((node) => node.id === GOLDEN_NODE), false);
	});
});

test("DELETE /api/graph/sources removes selected sources", { skip }, async () => {
	await withCaseServer("graph-delete-sources", {}, async (server) => {
		const base = server.url;

		const sourcesBefore = await getJson(base, "/api/graph/sources");
		const missingChoice = await call(base, "DELETE", "/api/graph/sources", { body: {} });
		assertJsonResponse(missingChoice, 400);
		assert.deepEqual(missingChoice.body, {
			error: "Session deletion must be explicitly selected or declined.",
			code: "invalid_source_deletion",
		});
		assert.deepEqual(await getJson(base, "/api/graph/sources"), sourcesBefore);

		const deleted = await call(base, "DELETE", "/api/graph/sources", {
			body: { sourceIds: [GOLDEN_NOTE], folderIds: [], deleteSessions: false },
		});
		assertJsonResponse(deleted);
		assertKeys(deleted.body, ["organization", "sources", "graphRevision"]);
		assert.equal(deleted.body.sources.some((source) => source.id === GOLDEN_NOTE), false);
		assert.equal(typeof deleted.body.graphRevision, "number");

		const fetched = await call(base, "GET", "/api/graph/sources");
		assertJsonResponse(fetched);
		assert.equal(fetched.body.sources.some((source) => source.id === GOLDEN_NOTE), false);
	});
});
