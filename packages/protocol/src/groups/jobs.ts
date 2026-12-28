import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
import { DispatchJobStatusSchema } from "@brainharness/schema/effect-schemas";
import { BadRequestError, InternalServerError } from "../errors.ts";

const JobsListResponseSchema = Schema.Struct({
	jobs: Schema.Array(DispatchJobStatusSchema),
	turnInFlight: Schema.Boolean,
});

export const JobsGroup = HttpApiGroup.make("jobs").add(
	HttpApiEndpoint.get("list", "/api/jobs", {
		query: {
			chatId: Schema.String,
		},
		success: JobsListResponseSchema,
		error: [BadRequestError, InternalServerError],
	}),
);
