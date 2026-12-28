import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
import { UserSettingsSchema } from "@brainharness/schema/effect-schemas";
import { BadRequestError, InternalServerError, NotFoundError } from "../errors.ts";

export const SettingsGroup = HttpApiGroup.make("settings").add(
	HttpApiEndpoint.get("get", "/api/settings", {
		success: UserSettingsSchema,
		error: [InternalServerError],
	}),
	HttpApiEndpoint.put("updateSection", "/api/settings/:section", {
		params: { section: Schema.String },
		payload: Schema.Unknown,
		success: Schema.Unknown,
		error: [BadRequestError, NotFoundError, InternalServerError],
	}),
	HttpApiEndpoint.get("getPrompts", "/api/settings/prompts", {
		success: Schema.Unknown,
		error: [InternalServerError],
	}),
	HttpApiEndpoint.put("updatePrompt", "/api/settings/prompts/*", {
		payload: Schema.Unknown,
		success: Schema.Unknown,
		error: [BadRequestError, InternalServerError],
	}),
	HttpApiEndpoint.delete("deletePrompt", "/api/settings/prompts/*", {
		success: Schema.Unknown,
		error: [BadRequestError, InternalServerError],
	}),
);
