/**
 * ServerFetch — builds a web-standard `(request: Request) => Promise<Response>`
 * handler serving the entire Effect `HttpApi` + access middleware (+ optional
 * static SPA) without binding a TCP port or installing signal handlers.
 *
 * Mirrors `@opencode/server/fetch`.
 */
export * as ServerFetch from "./fetch.ts";

import { Context, Effect, Layer } from "effect";
import { HttpEffect, HttpRouter, HttpServer } from "effect/http";
import { createApiRoutesLayer, initializeServerRuntime, wrapWebHandler, type WebDispatchOptions } from "./routes.ts";

export interface ServerFetchOptions extends WebDispatchOptions {
	/** Run model catalog + plugin initialization before returning the handler. Default: false in tests/SDK unless requested. */
	readonly initializeRuntime?: boolean;
}

export const build = (routes = createApiRoutesLayer()) =>
	Layer.build(routes.pipe(Layer.provide(HttpServer.layerServices)));

export const serve = (
	context: Context.Context<HttpRouter.HttpRouter>,
	options: WebDispatchOptions = {},
) => {
	const raw = Context.get(context, HttpRouter.HttpRouter)
		.asHttpEffect()
		.pipe(HttpEffect.toWebHandlerWith(context));
	return wrapWebHandler(raw, options);
};

export const makeWithContext = (options: ServerFetchOptions = {}) =>
	Effect.gen(function* () {
		if (options.initializeRuntime) {
			yield* initializeServerRuntime;
		}
		const context = yield* build();
		const handler = serve(context, options);
		return { handler, context };
	});

export const make = (options: ServerFetchOptions = {}) =>
	makeWithContext(options).pipe(Effect.map(({ handler }) => handler));
