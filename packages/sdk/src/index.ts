/**
 * @brainharness/sdk — in-process BrainHarness host executing the assembled
 * Effect `HttpApi` router directly in memory (zero open TCP port).
 *
 * Mirrors `@opencode/sdk`.
 */
import { Effect, Layer, ManagedRuntime } from "effect";
import { createClient, type ClientOptions } from "@brainharness/client";
import { ServerFetch, type ServerFetchOptions } from "@brainharness/server/fetch";
import { initializeServerRuntime } from "@brainharness/server/routes";
import { makeOwnedFetch } from "./owned-fetch.ts";

export interface BrainHarnessCreateOptions extends ServerFetchOptions {
	readonly headers?: ClientOptions["headers"];
	readonly baseUrl?: string;
}

export async function createBrainHarness(options: BrainHarnessCreateOptions = {}) {
	if (options.initializeRuntime) {
		await Effect.runPromise(initializeServerRuntime);
	}
	const runtime = ManagedRuntime.make(Layer.effectContext(ServerFetch.build()));
	const context = await runtime.contextEffect.pipe(Effect.runPromise);
	const served = ServerFetch.serve(context, options);
	const transport = makeOwnedFetch(served, () => runtime.dispose());
	const baseUrl = options.baseUrl ?? "http://brainharness.localhost";
	const client = createClient({
		baseUrl,
		fetch: transport.fetch,
		headers: options.headers,
	});

	return {
		...client,
		fetch: transport.fetch,
		handler: (request: Request) => transport.fetch(request),
		close: transport.close,
		[Symbol.asyncDispose]: transport.close,
	};
}

export const BrainHarness = { create: createBrainHarness };
export const LearnHarness = BrainHarness;
export type BrainHarnessInstance = Awaited<ReturnType<typeof createBrainHarness>>;
