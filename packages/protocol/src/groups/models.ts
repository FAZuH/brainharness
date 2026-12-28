import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
import {
	ModelCatalogRefreshResponseSchema,
	ModelCatalogResponseSchema,
} from "@brainharness/schema/effect-schemas";
import { BadGatewayError, InternalServerError } from "../errors.ts";

export const ModelsGroup = HttpApiGroup.make("models").add(
	HttpApiEndpoint.get("list", "/api/models", {
		success: ModelCatalogResponseSchema,
		error: [InternalServerError],
	}),
	HttpApiEndpoint.post("refresh", "/api/models", {
		success: ModelCatalogRefreshResponseSchema,
		error: [BadGatewayError, InternalServerError],
	}),
	HttpApiEndpoint.get("searchStatus", "/api/search", {
		success: Schema.Unknown,
		error: [InternalServerError],
	}),
);
