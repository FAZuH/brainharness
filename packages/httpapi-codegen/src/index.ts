import { isAbsolute, join } from "node:path";
import { Effect, FileSystem, PlatformError, Schema, SchemaAST } from "effect";
import { HttpMethod } from "effect/http";
import { HttpApi, HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";
import { format } from "prettier";

export type InputSource = "params" | "query" | "headers" | "payload";

export type InputField = {
	readonly name: string;
	readonly source: InputSource;
	readonly optional: boolean;
};

export type OperationInputField = {
	readonly name: string;
	readonly source: InputSource | "wildcard";
};

export type PayloadKind = "none" | "json" | "binary" | "multipart" | "text";
export type SuccessKind = "void" | "json" | "binary" | "text" | "sse" | "ndjson";

export type Operation = {
	readonly group: string;
	readonly name: string;
	readonly method: HttpMethod.HttpMethod;
	readonly path: string;
	readonly input: ReadonlyArray<OperationInputField>;
	readonly inputMode: "none" | "optional" | "required";
	readonly payloadKind: PayloadKind;
	readonly successKind: SuccessKind;
	readonly successStatus: number;
	readonly errors: ReadonlyArray<number>;
};

export type Output = {
	readonly operations: ReadonlyArray<Operation>;
	readonly files: ReadonlyArray<{
		readonly path: string;
		readonly content: string;
	}>;
};

export type TypeOverride = {
	readonly name: string;
	readonly import: string;
};

export class GenerationError extends Schema.TaggedError<GenerationError>()("GenerationError", {
	reason: Schema.String,
}) {
	override get message() {
		return this.reason;
	}
}

export type Endpoint = {
	readonly group: string;
	readonly sourceGroup: string;
	readonly endpoint: HttpApiEndpoint.Top;
	readonly params: Schema.Top | undefined;
	readonly query: Schema.Top | undefined;
	readonly headers: Schema.Top | undefined;
	readonly payload: Schema.Top | undefined;
	readonly payloadContentType: string | undefined;
	readonly payloadKind: PayloadKind;
	readonly success: Schema.Top;
	readonly successKind: SuccessKind;
	readonly successContentType: string | undefined;
	readonly successStatus: number;
	readonly input: ReadonlyArray<InputField>;
	readonly wildcardField: { readonly name: string; readonly source: "wildcard"; readonly optional: false } | undefined;
	readonly opaquePayload: boolean;
	readonly errors: ReadonlyArray<{ readonly status: number; readonly schema: Schema.Top }>;
	readonly operation: Operation;
};

export type Group = {
	readonly identifier: string;
	readonly sourceIdentifier: string;
	readonly endpoints: ReadonlyArray<Endpoint>;
};

export type Contract = {
	readonly groups: ReadonlyArray<Group>;
};

const Manifest = Schema.fromJsonString(Schema.Array(Schema.String));
const manifestName = ".httpapi-codegen.json";

const resolveHttpApiStatus = (ast: SchemaAST.AST): number | undefined =>
	SchemaAST.resolveAt<number>("httpApiStatus")(ast) ??
	(ast.checks === undefined ? (ast.context?.annotations?.httpApiStatus as number | undefined) : undefined);

const resolveHttpApiEncoding = SchemaAST.resolveAt<HttpApiSchema.Encoding>("~httpApiEncoding");

function isStreamTag<Tag extends HttpApiSchema.StreamSchema["_tag"]>(
	schema: Schema.Top,
	tag: Tag,
): schema is Extract<HttpApiSchema.StreamSchema, { readonly _tag: Tag }> {
	return "_tag" in schema && schema._tag === tag;
}

function detectPayloadKind(endpoint: HttpApiEndpoint.Top): {
	readonly schema: Schema.Top | undefined;
	readonly kind: PayloadKind;
	readonly contentType: string | undefined;
} {
	const entries = Array.from(endpoint.payload.entries());
	if (entries.length === 0) return { schema: undefined, kind: "none", contentType: undefined };
	if (entries.length > 1) {
		throw new GenerationError({ reason: `Multiple payload media types not supported: ${endpoint.identifier}` });
	}
	const [contentType, entry] = entries[0]!;
	const schema = entry.schemas[0];
	const tag = entry.encoding._tag;
	if (tag === "Multipart") return { schema, kind: "multipart", contentType };
	if (tag === "Uint8Array") return { schema, kind: "binary", contentType };
	if (tag === "Text") return { schema, kind: "text", contentType };
	if (tag === "Stream") {
		if (isStreamTag(schema, "StreamUint8Array")) return { schema, kind: "binary", contentType };
		if (isStreamTag(schema, "StreamNdjson")) return { schema, kind: "json", contentType };
	}
	return { schema, kind: "json", contentType };
}

function detectSuccessKind(endpoint: HttpApiEndpoint.Top): {
	readonly schema: Schema.Top;
	readonly kind: SuccessKind;
	readonly contentType: string | undefined;
	readonly status: number;
} {
	const successes = Array.from(endpoint.success);
	if (successes.length === 0) {
		return { schema: HttpApiSchema.NoContent, kind: "void", contentType: undefined, status: 204 };
	}
	if (successes.length > 1) {
		throw new GenerationError({ reason: `Multiple success schemas not supported: ${endpoint.identifier}` });
	}
	const schema = successes[0]!;
	const status = resolveHttpApiStatus(schema.ast) ?? 200;
	if (HttpApiSchema.isNoContent(schema.ast)) {
		return { schema, kind: "void", contentType: undefined, status };
	}
	if (isStreamTag(schema, "StreamSse")) {
		return { schema, kind: "sse", contentType: schema.contentType, status };
	}
	if (isStreamTag(schema, "StreamNdjson")) {
		return { schema, kind: "ndjson", contentType: schema.contentType, status };
	}
	if (isStreamTag(schema, "StreamUint8Array")) {
		return { schema, kind: "binary", contentType: schema.contentType, status };
	}
	const encoding = resolveHttpApiEncoding(schema.ast);
	if (encoding?._tag === "Uint8Array") {
		return { schema, kind: "binary", contentType: encoding.contentType, status };
	}
	if (encoding?._tag === "Text") {
		return { schema, kind: "text", contentType: encoding.contentType, status };
	}
	return { schema, kind: "json", contentType: encoding?.contentType ?? "application/json", status };
}

function includesUndefined(ast: SchemaAST.AST): boolean {
	if (SchemaAST.isUndefined(ast)) return true;
	return SchemaAST.isUnion(ast) && ast.types.some(includesUndefined);
}

function isFlattenableStruct(schema: Schema.Top): boolean {
	const ast = Schema.toType(schema).ast;
	return SchemaAST.isObjects(ast) && ast.indexSignatures.length === 0 && ast.propertySignatures.length > 0;
}

function extractInputFields(
	schema: Schema.Top | undefined,
	source: InputSource,
	opName: string,
	opaquePayload: boolean,
): ReadonlyArray<InputField> {
	if (schema === undefined) return [];
	if (source === "payload" && opaquePayload) {
		const optional = includesUndefined(Schema.toType(schema).ast) || SchemaAST.isOptional(schema.ast);
		return [{ name: "payload", source: "payload", optional }];
	}
	const ast = Schema.toType(schema).ast;
	if (!SchemaAST.isObjects(ast) || ast.indexSignatures.length > 0) {
		if (source === "payload") {
			const optional = includesUndefined(ast) || SchemaAST.isOptional(schema.ast);
			return [{ name: "payload", source: "payload", optional }];
		}
		throw new GenerationError({ reason: `Input schema must be a struct: ${opName}.${source}` });
	}
	return ast.propertySignatures.map((prop) => {
		if (typeof prop.name !== "string") {
			throw new GenerationError({ reason: `Input field must have a string name: ${opName}.${source}` });
		}
		return {
			name: prop.name,
			source,
			optional: SchemaAST.isOptional(prop.type) || includesUndefined(prop.type),
		};
	});
}

function detectWildcard(path: string, inputs: ReadonlyArray<InputField>) {
	if (!path.includes("*")) return undefined;
	if (path.indexOf("*") !== path.lastIndexOf("*") || !path.endsWith("*")) {
		throw new GenerationError({ reason: `Unsupported wildcard path: ${path} (only trailing /* is supported)` });
	}
	const name = inputs.some((f) => f.name === "path") ? "wildcard" : "path";
	return { name, source: "wildcard" as const, optional: false as const };
}

export function compile<Id extends string, Groups extends HttpApiGroup.Constraint>(
	api: HttpApi.HttpApi<Id, Groups>,
	options?: {
		readonly groupNames?: Readonly<Record<string, string>>;
		readonly omitEndpoints?: ReadonlySet<string>;
	},
): Contract {
	const groupMap = new Map<string, { sourceIdentifier: string; endpoints: Array<Endpoint> }>();

	HttpApi.reflect(api, {
		onGroup() {},
		onEndpoint({ group, endpoint, errors }) {
			if (options?.omitEndpoints?.has(`${group.identifier}.${endpoint.identifier}`) || options?.omitEndpoints?.has(endpoint.identifier)) {
				return;
			}
			const groupName = options?.groupNames?.[group.identifier] ?? group.identifier;
			const opName = `${groupName}.${endpoint.identifier}`;

			const payloadInfo = detectPayloadKind(endpoint);
			const successInfo = detectSuccessKind(endpoint);
			const opaquePayload =
				payloadInfo.schema !== undefined &&
				(payloadInfo.kind === "binary" ||
					payloadInfo.kind === "multipart" ||
					payloadInfo.kind === "text" ||
					!isFlattenableStruct(payloadInfo.schema));

			const input: Array<InputField> = [
				...extractInputFields(endpoint.params, "params", opName, false),
				...extractInputFields(endpoint.query, "query", opName, false),
				...extractInputFields(endpoint.headers, "headers", opName, false),
				...extractInputFields(payloadInfo.schema, "payload", opName, opaquePayload),
			];

			const seen = new Map<string, InputSource>();
			for (const field of input) {
				const existing = seen.get(field.name);
				if (existing !== undefined) {
					throw new GenerationError({
						reason: `Input field collision in ${opName}: "${field.name}" in both ${existing} and ${field.source}`,
					});
				}
				seen.set(field.name, field.source);
			}

			const wildcardField = detectWildcard(endpoint.path, input);
			const allInputs: Array<OperationInputField> = [
				...input.map(({ name, source }) => ({ name, source })),
				...(wildcardField ? [{ name: wildcardField.name, source: wildcardField.source }] : []),
			];
			const inputMode: Operation["inputMode"] =
				allInputs.length === 0
					? "none"
					: wildcardField === undefined && input.every((f) => f.optional)
						? "optional"
						: "required";

			const errorList = Array.from(errors)
				.toSorted(([a], [b]) => a - b)
				.flatMap(([status, schemas]) => schemas.map((schema) => ({ status, schema })));

			const compiled: Endpoint = {
				group: groupName,
				sourceGroup: group.identifier,
				endpoint,
				params: endpoint.params,
				query: endpoint.query,
				headers: endpoint.headers,
				payload: payloadInfo.schema,
				payloadContentType: payloadInfo.contentType,
				payloadKind: payloadInfo.kind,
				success: successInfo.schema,
				successKind: successInfo.kind,
				successContentType: successInfo.contentType,
				successStatus: successInfo.status,
				input,
				wildcardField,
				opaquePayload,
				errors: errorList,
				operation: {
					group: groupName,
					name: endpoint.identifier,
					method: endpoint.method,
					path: endpoint.path,
					input: allInputs,
					inputMode,
					payloadKind: payloadInfo.kind,
					successKind: successInfo.kind,
					successStatus: successInfo.status,
					errors: [...new Set(errorList.map((e) => e.status))],
				},
			};

			const bucket = groupMap.get(groupName) ?? { sourceIdentifier: group.identifier, endpoints: [] };
			bucket.endpoints.push(compiled);
			groupMap.set(groupName, bucket);
		},
	});

	const groups: Array<Group> = [];
	for (const [identifier, { sourceIdentifier, endpoints }] of groupMap) {
		groups.push({ identifier, sourceIdentifier, endpoints });
	}
	return { groups };
}

function identifierPart(value: string): string {
	const id = value
		.split(/[^A-Za-z0-9]+/)
		.filter(Boolean)
		.map((part) => `${part[0]?.toUpperCase() ?? ""}${part.slice(1)}`)
		.join("");
	return /^[A-Za-z_$]/.test(id) ? id : `_${id}`;
}

function typePrefix(group: Group, endpoint: Endpoint): string {
	return `${identifierPart(group.identifier)}${identifierPart(endpoint.endpoint.identifier)}`;
}

function opKey(group: Group, endpoint: Endpoint): string {
	return `${group.identifier}.${endpoint.endpoint.identifier}`;
}

function operations(groups: ReadonlyArray<Group>): ReadonlyArray<Operation> {
	return groups.flatMap((g) => g.endpoints.map((e) => e.operation));
}

function simpleTsType(ast: SchemaAST.AST): string {
	if (SchemaAST.isString(ast)) return "string";
	if (SchemaAST.isNumber(ast)) return "number";
	if (SchemaAST.isBoolean(ast)) return "boolean";
	if (SchemaAST.isNull(ast)) return "null";
	if (SchemaAST.isUndefined(ast)) return "undefined";
	if (SchemaAST.isVoid(ast)) return "void";
	if (SchemaAST.isNever(ast)) return "never";
	if (SchemaAST.isAny(ast) || SchemaAST.isUnknown(ast)) return "unknown";
	if (SchemaAST.isLiteral(ast)) return JSON.stringify(ast.literal);
	if (SchemaAST.isUnion(ast)) {
		const parts = [...new Set(ast.types.map(simpleTsType))];
		return parts.length === 0 ? "never" : parts.join(" | ");
	}
	if (SchemaAST.isArrays(ast)) {
		if (ast.elements.length === 0 && ast.rest.length === 1) {
			return `ReadonlyArray<${simpleTsType(ast.rest[0]!)}>`;
		}
		return "ReadonlyArray<unknown>";
	}
	if (SchemaAST.isObjects(ast)) {
		if (ast.propertySignatures.length === 0 && ast.indexSignatures.length === 1) {
			const idx = ast.indexSignatures[0]!;
			return `Record<${simpleTsType(idx.parameter)}, ${simpleTsType(idx.type)}>`;
		}
		if (ast.propertySignatures.length > 0 && ast.indexSignatures.length === 0) {
			const fields = ast.propertySignatures.map((p) => {
				const opt = SchemaAST.isOptional(p.type) ? "?" : "";
				return `readonly ${JSON.stringify(String(p.name))}${opt}: ${simpleTsType(p.type)}`;
			});
			return `{ ${fields.join("; ")} }`;
		}
		return "Record<string, unknown>";
	}
	if (SchemaAST.isDeclaration(ast)) {
		const id = SchemaAST.resolveIdentifier(ast);
		if (id === "Uint8Array") return "Uint8Array";
		return "unknown";
	}
	return "unknown";
}

function fieldTsType(schema: Schema.Top | undefined, field: InputField, endpoint: Endpoint): string {
	if (field.source === "payload") {
		if (endpoint.payloadKind === "binary") return "globalThis.Uint8Array | globalThis.Blob | globalThis.ArrayBuffer";
		if (endpoint.payloadKind === "multipart") return "globalThis.FormData";
		if (endpoint.payloadKind === "text") return "string";
		if (endpoint.opaquePayload) return schema ? simpleTsType(Schema.toType(schema).ast) : "unknown";
	}
	if (!schema) return "unknown";
	const ast = Schema.toType(schema).ast;
	if (!SchemaAST.isObjects(ast)) return simpleTsType(ast);
	const prop = ast.propertySignatures.find((p) => p.name === field.name);
	if (!prop) return "unknown";
	return simpleTsType(prop.type);
}

function outputTsType(endpoint: Endpoint, override?: TypeOverride): string {
	if (override) return override.name;
	if (endpoint.successKind === "void") return "void";
	if (endpoint.successKind === "binary") return "Uint8Array";
	if (endpoint.successKind === "text") return "string";
	if (endpoint.successKind === "sse") return "SseMessage";
	if (endpoint.successKind === "ndjson") return "unknown";
	return simpleTsType(Schema.toType(endpoint.success).ast);
}

function renderPromisePath(path: string, endpoint: Endpoint): string {
	const paramNames = new Set(endpoint.input.filter((f) => f.source === "params").map((f) => f.name));
	const base = endpoint.wildcardField ? path.slice(0, -1) : path;
	const parts = base.split(/(:[A-Za-z_][A-Za-z0-9_]*)/g).filter(Boolean);
	const template = parts
		.map((seg) => {
			if (!seg.startsWith(":")) return seg.replaceAll("`", "\\`");
			const name = seg.slice(1);
			if (!paramNames.has(name)) {
				throw new GenerationError({ reason: `Missing path parameter "${name}" for ${endpoint.group}.${endpoint.endpoint.identifier}` });
			}
			return `\${encodeURIComponent(String(input[${JSON.stringify(name)}]))}`;
		})
		.join("");
	const tail = endpoint.wildcardField
		? `\${encodePath(input[${JSON.stringify(endpoint.wildcardField.name)}])}`
		: "";
	return `\`${template}${tail}\``;
}

export function emitPromise(
	contract: Contract,
	options?: {
		readonly sseModule?: string;
		readonly outputTypes?: Readonly<Record<string, TypeOverride>>;
		readonly inputTypes?: Readonly<Record<string, TypeOverride>>;
	},
): Output {
	const sseModule = options?.sseModule ?? "../sse.js";
	const groups = contract.groups;
	const imports = new Set<string>();
	const usesSse = groups.some((g) => g.endpoints.some((e) => e.successKind === "sse"));
	const usesNdjson = groups.some((g) => g.endpoints.some((e) => e.successKind === "ndjson"));
	if (usesSse) imports.add(`import type { SseMessage } from ${JSON.stringify(sseModule)}`);

	const typeDefs: Array<string> = [];
	const typeNames: Array<string> = [];

	for (const group of groups) {
		for (const ep of group.endpoints) {
			const prefix = typePrefix(group, ep);
			const key = opKey(group, ep);
			const inOverride = options?.inputTypes?.[key];
			const outOverride = options?.outputTypes?.[key];
			if (inOverride) imports.add(inOverride.import);
			if (outOverride) imports.add(outOverride.import);

			if (ep.operation.inputMode !== "none") {
				if (inOverride) {
					typeDefs.push(`export type ${prefix}Input = ${inOverride.name}`);
				} else {
					const schemaBySource = {
						params: ep.params,
						query: ep.query,
						headers: ep.headers,
						payload: ep.payload,
					};
					const fields = [
						...ep.input.map((f) => {
							const opt = f.optional ? "?" : "";
							return `readonly ${JSON.stringify(f.name)}${opt}: ${fieldTsType(schemaBySource[f.source], f, ep)}`;
						}),
						...(ep.wildcardField
							? [`readonly ${JSON.stringify(ep.wildcardField.name)}: string`]
							: []),
					];
					typeDefs.push(`export type ${prefix}Input = { ${fields.join("; ")} }`);
				}
				typeNames.push(`${prefix}Input`);
			}
			typeDefs.push(`export type ${prefix}Output = ${outputTsType(ep, outOverride)}`);
			typeNames.push(`${prefix}Output`);
		}
	}

	const clientErrorTs = `export type ClientErrorReason =
	| "Transport"
	| "HttpError"
	| "UnexpectedStatus"
	| "UnsupportedContentType"
	| "MalformedResponse"
	| "SseEventTooLarge"

export class ClientError extends Error {
	override readonly name = "ClientError"
	readonly status?: number
	readonly code?: string
	readonly body?: unknown
	constructor(
		readonly reason: ClientErrorReason,
		options?: ErrorOptions & {
			readonly status?: number
			readonly code?: string
			readonly body?: unknown
			readonly detail?: string | null
		},
	) {
		const detail = options?.detail ?? (options?.cause instanceof Error ? options.cause.message : undefined)
		const suffix = detail ? \`: \${detail}\` : options?.status !== undefined ? \` (\${options.status})\` : ""
		super(\`\${reason}\${suffix}\`, options)
		this.status = options?.status
		this.code = options?.code
		this.body = options?.body
	}
}
`;

	const sseImports = [
		...(usesSse ? ["readSse"] : []),
		...(usesNdjson ? ["readNdjson"] : []),
	];
	const sseImportLine = sseImports.length > 0 ? `import { ${sseImports.join(", ")} } from ${JSON.stringify(sseModule)}\n` : "";

	const groupBlocks = groups.map((group) => {
		const methods = group.endpoints.map((ep) => {
			const prefix = typePrefix(group, ep);
			const inputMode = ep.operation.inputMode;
			const paramDecl =
				inputMode === "none"
					? "requestOptions?: RequestOptions"
					: `input${inputMode === "optional" ? "?" : ""}: ${prefix}Input, requestOptions?: RequestOptions`;
			const pathExpr = renderPromisePath(ep.endpoint.path, ep);
			const access = (name: string) => `input${inputMode === "optional" ? "?." : ""}[${JSON.stringify(name)}]`;

			const queryFields = ep.input.filter((f) => f.source === "query");
			const headerFields = ep.input.filter((f) => f.source === "headers");
			const payloadFields = ep.input.filter((f) => f.source === "payload");

			const descParts: Array<string> = [
				`method: ${JSON.stringify(ep.endpoint.method)}`,
				`path: ${pathExpr}`,
			];
			if (queryFields.length > 0) {
				descParts.push(
					`query: { ${queryFields.map((f) => `${JSON.stringify(f.name)}: ${access(f.name)}`).join(", ")} }`,
				);
			}
			if (headerFields.length > 0) {
				descParts.push(
					`headers: { ${headerFields.map((f) => `${JSON.stringify(f.name)}: ${access(f.name)}`).join(", ")} }`,
				);
			}
			if (ep.payloadKind !== "none") {
				if (ep.opaquePayload) {
					descParts.push(`body: ${access(payloadFields[0]!.name)}`);
				} else {
					descParts.push(
						`body: { ${payloadFields.map((f) => `${JSON.stringify(f.name)}: ${access(f.name)}`).join(", ")} }`,
					);
				}
				descParts.push(`bodyKind: ${JSON.stringify(ep.payloadKind)}`);
			}
			const desc = `{ ${descParts.join(", ")} }`;

			const callExpr =
				ep.successKind === "void"
					? `requestVoid(${desc}, requestOptions)`
					: ep.successKind === "binary"
						? `requestBinary(${desc}, requestOptions)`
						: ep.successKind === "text"
							? `requestText(${desc}, requestOptions)`
							: ep.successKind === "sse"
								? `requestSse(${desc}, requestOptions)`
								: ep.successKind === "ndjson"
									? `requestNdjson<${prefix}Output>(${desc}, requestOptions)`
									: `requestJson<${prefix}Output>(${desc}, requestOptions)`;

			return `${JSON.stringify(ep.endpoint.identifier)}: Object.assign((${paramDecl}) => ${callExpr}, { raw: (${paramDecl}) => execute(${desc}, requestOptions) })`;
		});
		return `${JSON.stringify(group.identifier)}: { ${methods.join(",\n")} }`;
	});

	const clientTs = `// Generated by @brainharness/httpapi-codegen. Do not edit.
import type { ${typeNames.join(", ")} } from "./types.js"
import { ClientError } from "./client-error.js"
${sseImportLine}
export interface ClientOptions {
	readonly baseUrl?: string
	readonly fetch?: typeof globalThis.fetch
	readonly headers?: RequestInit["headers"]
}

export interface RequestOptions {
	readonly signal?: AbortSignal
	readonly headers?: RequestInit["headers"]
	/** Reports every chunk a streaming response receives. */
	readonly onActivity?: () => void
}

interface RequestDescriptor {
	readonly method: string
	readonly path: string
	readonly query?: Record<string, unknown>
	readonly headers?: Record<string, unknown>
	readonly body?: unknown
	readonly bodyKind?: "json" | "binary" | "multipart" | "text"
}

export function make(options: ClientOptions = {}) {
	const fetchFn = options.fetch ?? globalThis.fetch
	const baseUrl = options.baseUrl ?? ""

	const buildUrl = (path: string, query?: Record<string, unknown>): string => {
		const params = new URLSearchParams()
		for (const [key, value] of Object.entries(query ?? {})) appendQuery(params, key, value)
		const search = params.toString()
		if (/^https?:\\/\\//i.test(baseUrl)) {
			const base = new URL(baseUrl)
			if (!base.pathname.endsWith("/")) base.pathname += "/"
			const url = new URL(path.startsWith("/") ? path.slice(1) : path, base)
			if (search) url.search = search
			return url.toString()
		}
		const prefix = baseUrl.endsWith("/") ? baseUrl.slice(0, -1) : baseUrl
		return \`\${prefix}\${path}\${search ? \`?\${search}\` : ""}\`
	}

	const prepare = (descriptor: RequestDescriptor, requestOptions?: RequestOptions) => {
		const url = buildUrl(descriptor.path, descriptor.query)
		const headers = new Headers(options.headers)
		for (const [key, value] of Object.entries(descriptor.headers ?? {})) {
			if (value !== undefined && value !== null) headers.set(key, String(value))
		}
		for (const [key, value] of new Headers(requestOptions?.headers)) headers.set(key, value)

		let body: BodyInit | undefined
		if (descriptor.body !== undefined) {
			if (descriptor.bodyKind === "multipart") {
				body = descriptor.body as FormData
				// Do not set content-type: fetch appends the multipart boundary automatically.
			} else if (descriptor.bodyKind === "binary") {
				body = descriptor.body as BodyInit
				if (!headers.has("content-type")) headers.set("content-type", "application/octet-stream")
			} else if (descriptor.bodyKind === "text") {
				body = String(descriptor.body)
				if (!headers.has("content-type")) headers.set("content-type", "text/plain; charset=utf-8")
			} else {
				body = JSON.stringify(descriptor.body)
				if (!headers.has("content-type")) headers.set("content-type", "application/json")
			}
		}

		return {
			url,
			init: {
				method: descriptor.method,
				signal: requestOptions?.signal,
				headers,
				body,
			} satisfies RequestInit,
		}
	}

	const execute = async (descriptor: RequestDescriptor, requestOptions?: RequestOptions): Promise<Response> => {
		try {
			const prepared = prepare(descriptor, requestOptions)
			return await fetchFn(prepared.url, prepared.init)
		} catch (cause) {
			throw new ClientError("Transport", { cause })
		}
	}

	const throwForStatus = async (response: Response): Promise<never> => {
		let text = ""
		try {
			text = await response.text()
		} catch {}
		let body: unknown = text || undefined
		let detail: string | undefined
		let code: string | undefined
		if (text) {
			try {
				const parsed = JSON.parse(text) as unknown
				body = parsed
				if (parsed && typeof parsed === "object") {
					if ("error" in parsed && typeof (parsed as { error?: unknown }).error === "string") {
						detail = (parsed as { error: string }).error
					}
					if ("code" in parsed && typeof (parsed as { code?: unknown }).code === "string") {
						code = (parsed as { code: string }).code
					}
				}
			} catch {
				detail = text
			}
		}
		throw new ClientError("HttpError", {
			status: response.status,
			code,
			body,
			detail: detail ?? response.statusText ?? String(response.status),
		})
	}

	const requestVoid = async (descriptor: RequestDescriptor, requestOptions?: RequestOptions): Promise<void> => {
		const response = await execute(descriptor, requestOptions)
		if (!response.ok) return throwForStatus(response)
		try {
			await response.body?.cancel()
		} catch {}
	}

	const requestJson = async <A>(descriptor: RequestDescriptor, requestOptions?: RequestOptions): Promise<A> => {
		const response = await execute(descriptor, requestOptions)
		if (!response.ok) return throwForStatus(response)
		if (response.status === 204) return undefined as A
		let text: string
		try {
			text = await response.text()
		} catch (cause) {
			throw new ClientError("Transport", { cause })
		}
		if (text === "") throw new ClientError("MalformedResponse", { detail: "Empty JSON response" })
		try {
			return JSON.parse(text) as A
		} catch (cause) {
			throw new ClientError("MalformedResponse", { cause })
		}
	}

	const requestText = async (descriptor: RequestDescriptor, requestOptions?: RequestOptions): Promise<string> => {
		const response = await execute(descriptor, requestOptions)
		if (!response.ok) return throwForStatus(response)
		try {
			return await response.text()
		} catch (cause) {
			throw new ClientError("Transport", { cause })
		}
	}

	const requestBinary = async (descriptor: RequestDescriptor, requestOptions?: RequestOptions): Promise<Uint8Array> => {
		const response = await execute(descriptor, requestOptions)
		if (!response.ok) return throwForStatus(response)
		try {
			return new Uint8Array(await response.arrayBuffer())
		} catch (cause) {
			throw new ClientError("Transport", { cause })
		}
	}

	${
		usesSse
			? `const requestSse = (descriptor: RequestDescriptor, requestOptions?: RequestOptions) => ({
		async *[Symbol.asyncIterator]() {
			const response = await execute(descriptor, requestOptions)
			if (!response.ok) await throwForStatus(response)
			if (!response.body) throw new ClientError("MalformedResponse", { detail: "Missing SSE response body" })
			yield* readSse(response.body, { signal: requestOptions?.signal, onActivity: requestOptions?.onActivity })
		},
	})`
			: ""
	}

	${
		usesNdjson
			? `const requestNdjson = <A>(descriptor: RequestDescriptor, requestOptions?: RequestOptions) => ({
		async *[Symbol.asyncIterator]() {
			const response = await execute(descriptor, requestOptions)
			if (!response.ok) await throwForStatus(response)
			if (!response.body) throw new ClientError("MalformedResponse", { detail: "Missing NDJSON response body" })
			yield* readNdjson<A>(response.body, { signal: requestOptions?.signal, onActivity: requestOptions?.onActivity })
		},
	})`
			: ""
	}

	return {
		${groupBlocks.join(",\n")}
	}
}

function encodePath(value: string): string {
	return value
		.split("/")
		.map((segment) => encodeURIComponent(segment))
		.join("/")
}

function appendQuery(params: URLSearchParams, key: string, value: unknown): void {
	if (value === undefined) return
	if (value === null) {
		params.append(key, "null")
		return
	}
	if (Array.isArray(value)) {
		for (const item of value) appendQuery(params, key, item)
		return
	}
	if (typeof value === "object") {
		for (const [child, item] of Object.entries(value)) appendQuery(params, \`\${key}[\${child}]\`, item)
		return
	}
	params.append(key, String(value))
}
`;

	const typesTs = `// Generated by @brainharness/httpapi-codegen. Do not edit.
${[...imports].join("\n")}

${typeDefs.join("\n\n")}
`;

	const indexTs = `// Generated by @brainharness/httpapi-codegen. Do not edit.
export { ClientError, type ClientErrorReason } from "./client-error.js"
export { make, type ClientOptions, type RequestOptions } from "./client.js"
export * from "./types.js"
`;

	return {
		operations: operations(groups),
		files: [
			{ path: "client-error.ts", content: clientErrorTs },
			{ path: "types.ts", content: typesTs },
			{ path: "client.ts", content: clientTs },
			{ path: "index.ts", content: indexTs },
		],
	};
}

export function emitEffectImported(
	contract: Contract,
	options: {
		readonly module: string;
		readonly api: string;
	},
): Output {
	const groups = contract.groups;
	const usesStream = groups.some((g) =>
		g.endpoints.some((e) => e.successKind === "sse" || e.successKind === "ndjson" || e.successKind === "binary"),
	);

	const clientErrorTs = `// Generated by @brainharness/httpapi-codegen. Do not edit.
import { Schema } from "effect"

export class ClientError extends Schema.TaggedError<ClientError>()("ClientError", {
	cause: Schema.Defect(),
}) {}
`;

	const groupAdapters = groups.map((group) => {
		const rawGroup = `RawClient[${JSON.stringify(group.sourceIdentifier)}]`;
		const methods = group.endpoints.map((ep) => {
			const id = ep.endpoint.identifier;
			const isStream = ep.successKind === "sse" || ep.successKind === "ndjson" || ep.successKind === "binary";
			const rawCall = `raw[${JSON.stringify(id)}](req as Parameters<${rawGroup}[${JSON.stringify(id)}]>[0])`;
			const body = isStream
				? `${rawCall}.pipe(Effect.mapError(mapClientError))`
				: `${rawCall}.pipe(Effect.mapError(mapClientError))`;
			const hasInput = ep.params !== undefined || ep.query !== undefined || ep.headers !== undefined || ep.payload !== undefined;
			if (!hasInput) {
				return `${JSON.stringify(id)}: () => { const req = {}; return ${body} }`;
			}
			return `${JSON.stringify(id)}: (req: Parameters<${rawGroup}[${JSON.stringify(id)}]>[0]) => ${body}`;
		});
		return `${JSON.stringify(group.identifier)}: (() => { const raw = client[${JSON.stringify(group.sourceIdentifier)}]; return { ${methods.join(",\n")} } })()`;
	});

	const clientTs = `// Generated by @brainharness/httpapi-codegen. Do not edit.
import { Effect${usesStream ? ", Stream" : ""}, Schema } from "effect"
import { HttpClientError } from "effect/http"
import { HttpApiClient } from "effect/http-api"
import { ${options.api} } from ${JSON.stringify(options.module)}
import { ClientError } from "./client-error.js"

type RawClient = HttpApiClient.ForApi<typeof ${options.api}>

const mapClientError = <E>(error: E) =>
	HttpClientError.isHttpClientError(error) || Schema.isSchemaError(error)
		? new ClientError({ cause: error })
		: error

export const make = (options?: { readonly baseUrl?: URL | string }) =>
	HttpApiClient.make(${options.api}, options).pipe(
		Effect.map((client: RawClient) => ({
			raw: client,
			${groupAdapters.join(",\n")}
		})),
	)

export type EffectClient = Effect.Success<ReturnType<typeof make>>
export { ${usesStream ? "Stream" : ""} }
`.replace("export {  }\n", "");

	const indexTs = `// Generated by @brainharness/httpapi-codegen. Do not edit.
export { ClientError } from "./client-error.js"
export { make, type EffectClient } from "./client.js"
`;

	return {
		operations: operations(groups),
		files: [
			{ path: "client-error.ts", content: clientErrorTs },
			{ path: "client.ts", content: clientTs },
			{ path: "index.ts", content: indexTs },
		],
	};
}

function isSafeOutputPath(path: string): boolean {
	return path !== manifestName && !isAbsolute(path) && path !== "." && path !== ".." && !/[\\/]/.test(path);
}

export function write(
	output: Output,
	directory: string,
): Effect.Effect<void, GenerationError | PlatformError.PlatformError, FileSystem.FileSystem> {
	return Effect.gen(function* () {
		const paths = new Set<string>();
		const normalizedPaths = new Set<string>();
		for (const file of output.files) {
			if (!isSafeOutputPath(file.path)) {
				return yield* new GenerationError({ reason: `Unsafe output path: ${file.path}` });
			}
			const lower = file.path.toLowerCase();
			if (normalizedPaths.has(lower)) {
				return yield* new GenerationError({ reason: `Duplicate output path: ${file.path}` });
			}
			normalizedPaths.add(lower);
			paths.add(file.path);
		}
		const fs = yield* FileSystem.FileSystem;
		yield* fs.makeDirectory(directory, { recursive: true });
		const manifest = join(directory, manifestName);
		const previous = (yield* fs.exists(manifest))
			? yield* fs.readFileString(manifest).pipe(
					Effect.flatMap(Schema.decodeUnknownEffect(Manifest)),
					Effect.mapError(() => new GenerationError({ reason: `Invalid generated file manifest: ${manifest}` })),
				)
			: [];
		if (previous.some((p) => !isSafeOutputPath(p))) {
			return yield* new GenerationError({ reason: `Invalid generated file manifest: ${manifest}` });
		}
		yield* Effect.forEach(
			previous.filter((p) => !paths.has(p)),
			(p) => fs.remove(join(directory, p), { force: true }),
			{ concurrency: 8, discard: true },
		);
		yield* Effect.forEach(
			output.files,
			(file) =>
				fs.exists(join(directory, file.path)).pipe(
					Effect.flatMap((exists) => (exists ? fs.stat(join(directory, file.path)) : Effect.undefined)),
					Effect.flatMap((info) =>
						info?.type === "SymbolicLink"
							? new GenerationError({ reason: `Unsafe output path: ${file.path}` })
							: Effect.void,
					),
				),
			{ concurrency: 8, discard: true },
		);
		yield* Effect.forEach(
			output.files,
			(file) =>
				Effect.tryPromise({
					try: () => format(file.content, { filepath: file.path, parser: "typescript", useTabs: true, printWidth: 120 }),
					catch: (error) => new GenerationError({ reason: `Failed to format ${file.path}: ${String(error)}` }),
				}).pipe(Effect.flatMap((content) => fs.writeFileString(join(directory, file.path), content))),
			{ concurrency: 8, discard: true },
		);
		const manifestJson = JSON.stringify(output.files.map((f) => f.path).sort());
		const manifestContent = yield* Effect.tryPromise({
			try: () => format(manifestJson, { filepath: manifest, parser: "json", printWidth: 120 }),
			catch: (error) => new GenerationError({ reason: `Failed to format ${manifest}: ${String(error)}` }),
		});
		yield* fs.writeFileString(manifest, manifestContent);
	});
}
