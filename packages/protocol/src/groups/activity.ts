import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
import {
	BadRequestError,
	ConflictError,
	InternalServerError,
	NotFoundError,
} from "../errors.ts";

export const ActivityGroup = HttpApiGroup.make("activity").add(
	HttpApiEndpoint.get("get", "/api/activity", {
		success: Schema.Unknown,
		error: [InternalServerError],
	}),
	HttpApiEndpoint.post("abort", "/api/activity/abort", {
		payload: Schema.Unknown,
		success: Schema.Unknown,
		error: [BadRequestError, NotFoundError, ConflictError, InternalServerError],
	}),
);
