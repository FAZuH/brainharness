import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Schema } from "effect";
import { HttpApi, HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";
import { compile, emitEffectImported, emitPromise, GenerationError } from "./index.ts";

class NotFound extends Schema.TaggedError<NotFound>()(
	"NotFound",
	{ error: Schema.String },
	{ httpApiStatus: 404 },
) {}

const TestApi = HttpApi.make("test")
	.add(
		HttpApiGroup.make("items").add(
			HttpApiEndpoint.get("list", "/api/items", {
				query: { tag: Schema.optionalKey(Schema.String) },
				success: Schema.Array(Schema.Struct({ id: Schema.String })),
			}),
			HttpApiEndpoint.get("get", "/api/items/:id", {
				params: { id: Schema.String },
				success: Schema.Struct({ id: Schema.String, name: Schema.String }),
				error: [NotFound],
			}),
			HttpApiEndpoint.post("upload", "/api/items/upload", {
				payload: Schema.Unknown.pipe(HttpApiSchema.asMultipart()),
				success: Schema.Unknown,
			}),
			HttpApiEndpoint.post("rawBin", "/api/items/bin/:engine", {
				params: { engine: Schema.String },
				headers: { "x-config": Schema.optionalKey(Schema.String) },
				payload: Schema.Uint8Array.pipe(HttpApiSchema.asUint8Array()),
				success: Schema.Unknown,
			}),
			HttpApiEndpoint.get("asset", "/api/items/:id/assets/*", {
				params: { id: Schema.String },
				success: HttpApiSchema.StreamUint8Array(),
			}),
			HttpApiEndpoint.get("markdown", "/api/items/:id/md", {
				params: { id: Schema.String },
				success: Schema.String.pipe(HttpApiSchema.asText({ contentType: "text/markdown" })),
			}),
			HttpApiEndpoint.get("events", "/api/items/events", {
				success: HttpApiSchema.StreamSse({ data: Schema.Unknown }),
			}),
			HttpApiEndpoint.post("streamNdjson", "/api/items/ndjson", {
				payload: Schema.Unknown,
				success: HttpApiSchema.StreamNdjson({ schema: Schema.Unknown }),
			}),
			HttpApiEndpoint.delete("remove", "/api/items/:id", {
				params: { id: Schema.String },
				success: HttpApiSchema.NoContent,
			}),
		),
	);

describe("httpapi-codegen", () => {
	it("compiles all supported payload, response, streaming, header, and wildcard shapes", () => {
		const contract = compile(TestApi);
		assert.equal(contract.groups.length, 1);
		const ops = contract.groups[0]!.endpoints;
		assert.equal(ops.length, 9);

		const byId = Object.fromEntries(ops.map((e) => [e.endpoint.identifier, e]));
		assert.equal(byId.upload!.payloadKind, "multipart");
		assert.equal(byId.rawBin!.payloadKind, "binary");
		assert.equal(byId.rawBin!.headers !== undefined, true);
		assert.equal(byId.asset!.successKind, "binary");
		assert.equal(byId.asset!.wildcardField?.name, "path");
		assert.equal(byId.markdown!.successKind, "text");
		assert.equal(byId.events!.successKind, "sse");
		assert.equal(byId.streamNdjson!.successKind, "ndjson");
		assert.equal(byId.remove!.successKind, "void");
		assert.deepEqual(byId.get!.operation.errors, [404]);
	});

	it("rejects non-trailing wildcards", () => {
		const badApi = HttpApi.make("bad").add(
			HttpApiGroup.make("g").add(
				HttpApiEndpoint.get("bad", "/api/*/foo", { success: Schema.Unknown }),
			),
		);
		assert.throws(() => compile(badApi), GenerationError);
	});

	it("emits zero-Effect Promise client with .raw access and reused SSE/NDJSON readers", () => {
		const contract = compile(TestApi);
		const out = emitPromise(contract, { sseModule: "../sse.js" });
		const paths = out.files.map((f) => f.path).sort();
		assert.deepEqual(paths, ["client-error.ts", "client.ts", "index.ts", "types.ts"]);

		const clientFile = out.files.find((f) => f.path === "client.ts")!.content;
		assert.match(clientFile, /import \{ readSse, readNdjson \} from "\.\.\/sse\.js"/);
		assert.doesNotMatch(clientFile, /from "effect"/);
		assert.doesNotMatch(clientFile, /from "node:/);
		assert.match(clientFile, /raw:\s*\(/);
		assert.match(clientFile, /bodyKind: "multipart"/);
		assert.match(clientFile, /bodyKind: "binary"/);
		assert.match(clientFile, /encodePath\(input\["path"\]\)/);
		assert.match(clientFile, /requestSse\(/);
		assert.match(clientFile, /requestNdjson</);
		assert.match(clientFile, /requestBinary\(/);
		assert.match(clientFile, /requestText\(/);
		assert.match(clientFile, /requestVoid\(/);

		const typesFile = out.files.find((f) => f.path === "types.ts")!.content;
		assert.match(typesFile, /globalThis\.FormData/);
		assert.match(typesFile, /globalThis\.Uint8Array \| globalThis\.Blob \| globalThis\.ArrayBuffer/);
		assert.match(typesFile, /export type ItemsEventsOutput = SseMessage/);
		assert.match(typesFile, /export type ItemsAssetOutput = Uint8Array/);
		assert.match(typesFile, /export type ItemsMarkdownOutput = string/);
	});

	it("emits Effect imported client", () => {
		const contract = compile(TestApi);
		const out = emitEffectImported(contract, {
			module: "@brainharness/protocol/client",
			api: "ClientApi",
		});
		const clientFile = out.files.find((f) => f.path === "client.ts")!.content;
		assert.match(clientFile, /HttpApiClient\.make\(ClientApi, options\)/);
		assert.match(clientFile, /ClientError/);
	});

	it("handles wildcard field name collision by renaming wildcard to 'wildcard'", () => {
		const api = HttpApi.make("col").add(
			HttpApiGroup.make("g").add(
				HttpApiEndpoint.get("get", "/api/files/*", {
					query: { path: Schema.optionalKey(Schema.String) },
					success: Schema.Unknown,
				}),
			),
		);
		const contract = compile(api);
		assert.equal(contract.groups[0]!.endpoints[0]!.wildcardField?.name, "wildcard");
	});
});
