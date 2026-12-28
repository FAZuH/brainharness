import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
import {
	BadGatewayError,
	BadRequestError,
	ConflictError,
	ForbiddenError,
	InternalServerError,
	NotFoundError,
	ServiceUnavailableError,
} from "../errors.ts";

export const ProvidersGroup = HttpApiGroup.make("providers").add(
	HttpApiEndpoint.get("listKeys", "/api/keys", {
		success: Schema.Unknown,
		error: [InternalServerError],
	}),
	HttpApiEndpoint.put("setKey", "/api/keys/:id", {
		params: { id: Schema.String },
		payload: Schema.Unknown,
		success: Schema.Unknown,
		error: [BadRequestError, NotFoundError, InternalServerError],
	}),
	HttpApiEndpoint.delete("deleteKey", "/api/keys/:id", {
		params: { id: Schema.String },
		success: Schema.Unknown,
		error: [BadRequestError, NotFoundError, InternalServerError],
	}),
	HttpApiEndpoint.get("getCustomProvider", "/api/custom-provider", {
		success: Schema.Unknown,
		error: [InternalServerError],
	}),
	HttpApiEndpoint.post("createCustomProvider", "/api/custom-provider", {
		payload: Schema.Unknown,
		success: Schema.Unknown,
		error: [BadRequestError, ConflictError, BadGatewayError, ServiceUnavailableError, InternalServerError],
	}),
	HttpApiEndpoint.patch("updateCustomProvider", "/api/custom-provider", {
		payload: Schema.Unknown,
		success: Schema.Unknown,
		error: [BadRequestError, NotFoundError, ConflictError, InternalServerError],
	}),
	HttpApiEndpoint.delete("deleteCustomProvider", "/api/custom-provider", {
		payload: Schema.optional(Schema.Unknown),
		success: Schema.Unknown,
		error: [BadRequestError, NotFoundError, InternalServerError],
	}),
	HttpApiEndpoint.get("antigravity", "/api/antigravity", {
		success: Schema.Unknown,
		error: [InternalServerError],
	}),
	HttpApiEndpoint.get("claudeCode", "/api/claude-code", {
		success: Schema.Unknown,
		error: [InternalServerError],
	}),
	HttpApiEndpoint.get("getSubscriptions", "/api/subscriptions", {
		success: Schema.Unknown,
		error: [InternalServerError],
	}),
	HttpApiEndpoint.post("updateSubscriptions", "/api/subscriptions", {
		payload: Schema.Unknown,
		success: Schema.Unknown,
		error: [BadRequestError, ForbiddenError, ConflictError, BadGatewayError, ServiceUnavailableError, InternalServerError],
	}),
	HttpApiEndpoint.get("getSubscriptionsBrowser", "/api/subscriptions/browser", {
		success: Schema.Unknown,
		error: [InternalServerError],
	}),
	HttpApiEndpoint.post("updateSubscriptionsBrowser", "/api/subscriptions/browser", {
		payload: Schema.Unknown,
		success: Schema.Unknown,
		error: [BadRequestError, ForbiddenError, ConflictError, ServiceUnavailableError, InternalServerError],
	}),
);
