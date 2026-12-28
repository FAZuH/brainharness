import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";
import { ThemeSchema } from "@brainharness/schema/effect-schemas";
import { BadRequestError, InternalServerError, NotFoundError } from "../errors.ts";

const ThemesListResponseSchema = Schema.Struct({
	themes: Schema.Array(ThemeSchema),
});

const ThemeCreateResponseSchema = Schema.Struct({
	theme: ThemeSchema,
});

export const ThemesGroup = HttpApiGroup.make("themes").add(
	HttpApiEndpoint.get("list", "/api/themes", {
		success: ThemesListResponseSchema,
		error: [InternalServerError],
	}),
	HttpApiEndpoint.post("create", "/api/themes", {
		payload: Schema.Unknown,
		success: ThemeCreateResponseSchema.pipe(HttpApiSchema.status(201)),
		error: [BadRequestError, InternalServerError],
	}),
	HttpApiEndpoint.delete("delete", "/api/themes/:id", {
		params: { id: Schema.String },
		success: Schema.Unknown,
		error: [BadRequestError, NotFoundError, InternalServerError],
	}),
);
