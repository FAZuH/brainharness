/**
 * Full route layer composing Effect 4.2.2 `HttpApiBuilder.layer(Api)` across
 * all 12 groups + `/openapi.json`, plus helper dispatch wrapping:
 *   1. API access guard (`checkApiAccess` — identical to former `proxy.ts`,
 *      zero request body cloning or truncation).
 *   2. Explicit `OPTIONS` / `405` handling on `/api/plugins/:id/documents/markdown`.
 *   3. Static SPA + public asset server with per-request `readThemeBoot()` and
 *      `window.__LH_BOOT__` HTML injection (outside `/api/*` and `/openapi.json`).
 */
import { Effect, Layer } from "effect";
import { HttpRouter } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";
import { Api } from "./api.ts";
import {
	ActivityHandlers,
	BootHandlers,
	ChatsHandlers,
	EventsHandlers,
	GraphHandlers,
	JobsHandlers,
	ModelsHandlers,
	pluginDocumentsMarkdownRoute,
	PluginsHandlers,
	ProvidersHandlers,
	SettingsHandlers,
	SttHandlers,
	ThemesHandlers,
} from "./handlers/index.ts";
import { checkApiAccess } from "./middleware/access.ts";
import { createStaticSpaHandler } from "./middleware/static-spa.ts";

export const AllApiHandlers = Layer.mergeAll(
	BootHandlers,
	EventsHandlers,
	ActivityHandlers,
	JobsHandlers,
	ChatsHandlers,
	GraphHandlers,
	ModelsHandlers,
	ProvidersHandlers,
	PluginsHandlers,
	SettingsHandlers,
	SttHandlers,
	ThemesHandlers,
);

export function createApiRoutesLayer() {
	return HttpApiBuilder.layer(Api, { openapiPath: "/openapi.json" }).pipe(
		Layer.provide(AllApiHandlers),
		Layer.provideMerge(HttpRouter.layer),
	);
}

const DOC_MARKDOWN_RE = /^\/api\/plugins\/([^/]+)\/documents\/markdown\/?$/;

export interface WebDispatchOptions {
	staticDir?: string;
	fallbackDirs?: string[];
	env?: Record<string, string | undefined>;
}

/**
 * Wrap the Effect-generated Web handler with:
 * - Static SPA serving (for non-`/api`, non-`/openapi.json` paths when `staticDir` is provided)
 * - Exact `apiRequestRefusal` access check (for `/api` and `/api/*`, without cloning bodies)
 * - Explicit `OPTIONS` / `405` dispatch for `/api/plugins/:id/documents/markdown`
 */
export function wrapWebHandler(
	apiHandler: (request: Request) => Promise<Response>,
	options: WebDispatchOptions = {},
): (request: Request) => Promise<Response> {
	const serveStatic = options.staticDir
		? createStaticSpaHandler({ staticDir: options.staticDir, fallbackDirs: options.fallbackDirs })
		: null;

	return async (request: Request): Promise<Response> => {
		const url = new URL(request.url);
		const pathname = url.pathname;

		// 1) Non-API routes -> static SPA / public assets (when enabled).
		if (serveStatic && pathname !== "/api" && !pathname.startsWith("/api/") && pathname !== "/openapi.json") {
			const res = serveStatic(request);
			if (res) return res;
		}

		// 2) API access guard (403 on unauthorized desktop or cross-site/rebinding browser requests).
		const refusal = checkApiAccess(request, options.env);
		if (refusal) return refusal;

		// 3) Explicit OPTIONS / 405 handling for `/api/plugins/:id/documents/markdown`
		//    (Effect 4.2.2 HttpApiBuilder returns 404 RouteNotFound for unregistered methods).
		const docMatch = DOC_MARKDOWN_RE.exec(pathname);
		if (docMatch && request.method.toUpperCase() !== "POST") {
			const method = request.method.toUpperCase() as keyof typeof pluginDocumentsMarkdownRoute;
			const handler = pluginDocumentsMarkdownRoute[method];
			if (typeof handler === "function") {
				let id = docMatch[1]!;
				try { id = decodeURIComponent(id); } catch { /* keep raw */ }
				return await (handler as (req: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>)(
					request,
					{ params: Promise.resolve({ id }) },
				);
			}
		}

		// 4) Delegate to Effect HttpApi router (`/api/*` and `/openapi.json`).
		return apiHandler(request);
	};
}

/** Run the one-time server bootstrap (DNS64 timeout, model catalog, plugins). */
export const initializeServerRuntime = Effect.gen(function* () {
	yield* Effect.promise(async () => {
		// Node's 250 ms per-address default abandons slow IPv4 connects on DNS64 networks with no IPv6 route.
		const net = await import("node:net");
		net.setDefaultAutoSelectFamilyAttemptTimeout(2000);
		const { initializeModelCatalog } = await import("./runtime/remote-model-catalog.ts");
		initializeModelCatalog();
		const { initializePlugins } = await import("./runtime/plugins.ts");
		try {
			await initializePlugins();
		} catch (error) {
			console.error("[plugins] Initialization failed; plugin management will report the error:", error);
		}
	});
});
