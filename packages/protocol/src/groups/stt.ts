import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";
import {
	BadGatewayError,
	BadRequestError,
	ClientClosedRequestError,
	ConflictError,
	InternalServerError,
	NotFoundError,
	PayloadTooLargeError,
	ServiceUnavailableError,
	UnsupportedMediaTypeError,
} from "../errors.ts";

export const SttGroup = HttpApiGroup.make("stt").add(
	HttpApiEndpoint.get("getCustomKey", "/api/stt/custom-key", {
		success: Schema.Unknown,
		error: [InternalServerError],
	}),
	HttpApiEndpoint.put("setCustomKey", "/api/stt/custom-key", {
		payload: Schema.Unknown,
		success: Schema.Unknown,
		error: [BadRequestError, InternalServerError],
	}),
	HttpApiEndpoint.delete("deleteCustomKey", "/api/stt/custom-key", {
		success: Schema.Unknown,
		error: [InternalServerError],
	}),
	HttpApiEndpoint.get("getLocal", "/api/stt/local", {
		success: Schema.Unknown,
		error: [InternalServerError],
	}),
	HttpApiEndpoint.post("downloadLocalModel", "/api/stt/local/model", {
		payload: Schema.optional(Schema.Unknown),
		success: Schema.Unknown,
		error: [BadRequestError, ConflictError, BadGatewayError, ServiceUnavailableError, InternalServerError],
	}),
	HttpApiEndpoint.delete("deleteLocalModel", "/api/stt/local/model", {
		success: Schema.Unknown,
		error: [ConflictError, InternalServerError],
	}),
	HttpApiEndpoint.get("getToken", "/api/stt/token", {
		success: Schema.Unknown,
		error: [BadGatewayError, ServiceUnavailableError, InternalServerError],
	}),
	HttpApiEndpoint.post("transcribe", "/api/stt/transcribe/:engine", {
		params: { engine: Schema.String },
		headers: {
			"x-dictation-config": Schema.optionalKey(Schema.String),
		},
		payload: Schema.Uint8Array.pipe(HttpApiSchema.asUint8Array()),
		success: Schema.Unknown,
		error: [
			BadRequestError,
			NotFoundError,
			ConflictError,
			PayloadTooLargeError,
			UnsupportedMediaTypeError,
			ClientClosedRequestError,
			BadGatewayError,
			ServiceUnavailableError,
			InternalServerError,
		],
	}),
);
