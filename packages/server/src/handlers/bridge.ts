/**
 * Thin Effect `HttpServerRequest` <-> Web `Request` / `Response` bridge used by
 * all 12 `HttpApiBuilder.group` handlers so every legacy route keeps 100%
 * pass-through of status codes, custom headers, streaming bodies (SSE, NDJSON,
 * binary, multipart FormData), bounded body readers, and excess JSON fields.
 */
import { Effect } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";

export type WebRouteHandler = (
	req: Request,
	ctx: { params: Promise<Record<string, string | string[]>> },
) => Response | Promise<Response>;

export function invokeWebHandler(
	handler: WebRouteHandler,
	params: Record<string, string | string[]> = {},
) {
	return Effect.gen(function* () {
		const req = yield* HttpServerRequest.HttpServerRequest;
		const webRequest = yield* HttpServerRequest.toWeb(req);
		const webResponse = yield* Effect.promise(async () =>
			handler(webRequest, { params: Promise.resolve(params) }),
		);
		return HttpServerResponse.fromWeb(webResponse);
	}).pipe(
		Effect.catch((err) =>
			Effect.succeed(
				HttpServerResponse.fromWeb(
					Response.json(
						{ error: err instanceof Error ? err.message : "Invalid HTTP request" },
						{ status: 400, headers: { "Cache-Control": "no-store" } },
					),
				),
			),
		),
	);
}

/** Extract trailing wildcard segments from `request.originalUrl` / `request.url`
 *  after a known prefix (Effect 4.2.2 `/*` routes omit the tail from `params`). */
export function extractWildcardSegments(url: string, prefixPattern: RegExp): string[] {
	const pathname = new URL(url, "http://localhost").pathname;
	const match = prefixPattern.exec(pathname);
	if (!match || !match[1]) return [];
	return match[1].split("/").filter(Boolean).map((seg) => {
		try {
			return decodeURIComponent(seg);
		} catch {
			return seg;
		}
	});
}
