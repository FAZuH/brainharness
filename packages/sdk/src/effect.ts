/**
 * @brainharness/sdk/effect — Effect-native in-process BrainHarness host.
 */
import { Effect, Layer, ManagedRuntime } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import { make as createEffectClient } from "@brainharness/client/effect";
import { ServerFetch, type ServerFetchOptions } from "@brainharness/server/fetch";
import { initializeServerRuntime } from "@brainharness/server/routes";
import { makeOwnedFetch } from "./owned-fetch.ts";

export const createEffectBrainHarness = (options: ServerFetchOptions = {}) =>
	Effect.gen(function* () {
		if (options.initializeRuntime) {
			yield* initializeServerRuntime;
		}
		const runtime = ManagedRuntime.make(Layer.effectContext(ServerFetch.build()));
		const context = yield* runtime.contextEffect;
		const served = ServerFetch.serve(context, options);
		const transport = makeOwnedFetch(served, () => runtime.dispose());
		const httpClient = yield* Effect.provide(
			HttpClient.HttpClient,
			FetchHttpClient.layer,
		);
		const boundClient = HttpClient.transformResponse(
			httpClient,
			Effect.provideService(FetchHttpClient.Fetch, transport.fetch),
		);
		const client = yield* createEffectClient({ baseUrl: "http://brainharness.localhost" }).pipe(
			Effect.provideService(HttpClient.HttpClient, boundClient),
		);
		return {
			...client,
			fetch: transport.fetch,
			close: () => Effect.promise(() => transport.close()),
		};
	});

export const BrainHarnessEffect = { create: createEffectBrainHarness };
