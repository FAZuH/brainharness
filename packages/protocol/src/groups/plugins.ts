import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";
import {
	BadGatewayError,
	BadRequestError,
	ConflictError,
	ForbiddenError,
	GatewayTimeoutError,
	GoneError,
	InternalServerError,
	MethodNotAllowedError,
	NotFoundError,
	PayloadTooLargeError,
	ServiceUnavailableError,
	UnsupportedMediaTypeError,
} from "../errors.ts";

export const PluginsGroup = HttpApiGroup.make("plugins").add(
	HttpApiEndpoint.get("list", "/api/plugins", {
		success: Schema.Unknown,
		error: [InternalServerError],
	}),
	HttpApiEndpoint.post("create", "/api/plugins", {
		payload: Schema.Unknown,
		success: Schema.Unknown,
		error: [BadRequestError, ForbiddenError, ConflictError, InternalServerError],
	}),
	HttpApiEndpoint.put("update", "/api/plugins", {
		payload: Schema.Unknown,
		success: Schema.Unknown,
		error: [BadRequestError, ForbiddenError, NotFoundError, ConflictError, InternalServerError],
	}),
	HttpApiEndpoint.put("updateOne", "/api/plugins/:id", {
		params: { id: Schema.String },
		payload: Schema.Unknown,
		success: Schema.Unknown,
		error: [BadRequestError, ForbiddenError, NotFoundError, ConflictError, InternalServerError],
	}),
	HttpApiEndpoint.get("asset", "/api/plugins/:id/assets/*", {
		params: { id: Schema.String },
		success: HttpApiSchema.StreamUint8Array(),
		error: [BadRequestError, ForbiddenError, NotFoundError, InternalServerError],
	}),
	HttpApiEndpoint.post("call", "/api/plugins/:id/call", {
		params: { id: Schema.String },
		payload: Schema.Unknown,
		success: Schema.Unknown,
		error: [
			BadRequestError,
			ForbiddenError,
			NotFoundError,
			ConflictError,
			ServiceUnavailableError,
			GatewayTimeoutError,
			InternalServerError,
		],
	}),
	// Note: server also handles OPTIONS/405 explicitly outside HttpApiEndpoint.post.
	HttpApiEndpoint.post("markdownDocument", "/api/plugins/:id/documents/markdown", {
		params: { id: Schema.String },
		payload: Schema.Unknown.pipe(HttpApiSchema.asMultipart()),
		success: Schema.Unknown,
		error: [
			BadRequestError,
			ForbiddenError,
			NotFoundError,
			MethodNotAllowedError,
			PayloadTooLargeError,
			UnsupportedMediaTypeError,
			InternalServerError,
		],
	}),
	HttpApiEndpoint.get("listCatalog", "/api/plugin-catalog", {
		success: Schema.Unknown,
		error: [BadGatewayError, ServiceUnavailableError, InternalServerError],
	}),
	HttpApiEndpoint.get("getCatalog", "/api/plugin-catalog/:id", {
		params: { id: Schema.String },
		success: Schema.Unknown,
		error: [BadRequestError, NotFoundError, BadGatewayError, ServiceUnavailableError, InternalServerError],
	}),
	HttpApiEndpoint.post("installCatalog", "/api/plugin-catalog/:id", {
		params: { id: Schema.String },
		payload: Schema.optional(Schema.Unknown),
		success: Schema.Unknown,
		error: [
			BadRequestError,
			ForbiddenError,
			NotFoundError,
			ConflictError,
			GoneError,
			BadGatewayError,
			ServiceUnavailableError,
			InternalServerError,
		],
	}),
	HttpApiEndpoint.delete("removeCatalog", "/api/plugin-catalog/:id", {
		params: { id: Schema.String },
		success: Schema.Unknown,
		error: [BadRequestError, ForbiddenError, NotFoundError, ConflictError, InternalServerError],
	}),
	HttpApiEndpoint.get("catalogImage", "/api/plugin-catalog/:id/image", {
		params: { id: Schema.String },
		success: HttpApiSchema.StreamUint8Array(),
		error: [BadRequestError, NotFoundError, BadGatewayError, ServiceUnavailableError, InternalServerError],
	}),
	HttpApiEndpoint.get("getCatalogUpdate", "/api/plugin-catalog/:id/update", {
		params: { id: Schema.String },
		success: Schema.Unknown,
		error: [BadRequestError, NotFoundError, BadGatewayError, ServiceUnavailableError, InternalServerError],
	}),
	HttpApiEndpoint.put("setCatalogUpdate", "/api/plugin-catalog/:id/update", {
		params: { id: Schema.String },
		payload: Schema.Unknown,
		success: Schema.Unknown,
		error: [BadRequestError, ForbiddenError, NotFoundError, ConflictError, InternalServerError],
	}),
	HttpApiEndpoint.post("applyCatalogUpdate", "/api/plugin-catalog/:id/update", {
		params: { id: Schema.String },
		payload: Schema.optional(Schema.Unknown),
		success: Schema.Unknown,
		error: [
			BadRequestError,
			ForbiddenError,
			NotFoundError,
			ConflictError,
			BadGatewayError,
			ServiceUnavailableError,
			InternalServerError,
		],
	}),
);
