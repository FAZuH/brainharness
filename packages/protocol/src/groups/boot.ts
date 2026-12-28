import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
import { BootSeedSchema } from "@brainharness/schema/effect-schemas";
import { InternalServerError } from "../errors.ts";

export const BootGroup = HttpApiGroup.make("boot").add(
	HttpApiEndpoint.get("get", "/api/boot", {
		success: BootSeedSchema,
		error: [InternalServerError],
	}),
);
