import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";
import { ChatDeleteModeSchema, GraphSnapshotSchema } from "@brainharness/schema/effect-schemas";
import {
	BadRequestError,
	ConflictError,
	InternalServerError,
	NotFoundError,
	PayloadTooLargeError,
	ServiceUnavailableError,
} from "../errors.ts";

export const GraphGroup = HttpApiGroup.make("graph").add(
	HttpApiEndpoint.get("get", "/api/graph", {
		success: GraphSnapshotSchema,
		error: [InternalServerError],
	}),
	HttpApiEndpoint.get("costs", "/api/graph/costs", {
		success: Schema.Unknown,
		error: [InternalServerError],
	}),
	HttpApiEndpoint.post("extractCoverage", "/api/graph/coverage/extract", {
		payload: Schema.Unknown,
		success: Schema.Unknown,
		error: [BadRequestError, NotFoundError, ConflictError, ServiceUnavailableError, InternalServerError],
	}),
	HttpApiEndpoint.post("import", "/api/graph/import", {
		payload: Schema.Unknown.pipe(HttpApiSchema.asMultipart()),
		success: Schema.Unknown,
		error: [BadRequestError, PayloadTooLargeError, InternalServerError],
	}),
	HttpApiEndpoint.delete("deleteNode", "/api/graph/nodes/:id", {
		params: { id: Schema.String },
		success: Schema.Unknown,
		error: [BadRequestError, NotFoundError, InternalServerError],
	}),
	HttpApiEndpoint.put("savePositions", "/api/graph/positions", {
		payload: Schema.Unknown,
		success: Schema.Unknown,
		error: [BadRequestError, InternalServerError],
	}),
	HttpApiEndpoint.get("getRenderSettings", "/api/graph/render-settings", {
		success: Schema.Unknown,
		error: [InternalServerError],
	}),
	HttpApiEndpoint.put("updateRenderSettings", "/api/graph/render-settings", {
		payload: Schema.Unknown,
		success: Schema.Unknown,
		error: [BadRequestError, InternalServerError],
	}),
	HttpApiEndpoint.get("listSources", "/api/graph/sources", {
		success: Schema.Unknown,
		error: [InternalServerError],
	}),
	HttpApiEndpoint.post("updateSources", "/api/graph/sources", {
		payload: Schema.Unknown,
		success: Schema.Unknown,
		error: [BadRequestError, NotFoundError, ConflictError, InternalServerError],
	}),
	HttpApiEndpoint.delete("deleteSources", "/api/graph/sources", {
		payload: Schema.Unknown,
		success: Schema.Unknown,
		error: [BadRequestError, NotFoundError, ConflictError, InternalServerError],
	}),
	HttpApiEndpoint.delete("deleteFolder", "/api/graph/sources/folders/:id", {
		params: { id: Schema.String },
		query: {
			mode: ChatDeleteModeSchema,
		},
		payload: Schema.Unknown,
		success: Schema.Unknown,
		error: [BadRequestError, NotFoundError, ConflictError, ServiceUnavailableError, InternalServerError],
	}),
	HttpApiEndpoint.get("status", "/api/graph/status", {
		success: Schema.Unknown,
		error: [InternalServerError],
	}),
);
