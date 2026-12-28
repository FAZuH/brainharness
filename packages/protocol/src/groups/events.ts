import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";
import { ServerEventSchema } from "@brainharness/schema/effect-schemas";
import { InternalServerError } from "../errors.ts";

export const EventsGroup = HttpApiGroup.make("events").add(
	HttpApiEndpoint.get("stream", "/api/events", {
		success: HttpApiSchema.StreamSse({
			data: ServerEventSchema,
			contentType: "text/event-stream",
		}),
		error: [InternalServerError],
	}),
);
