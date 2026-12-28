/**
 * API access guard matching the former `proxy.ts` policy WITHOUT cloning or
 * truncating streamed request bodies (covers `/api` and all `/api/*`, including
 * `/api/plugins/:id/documents/markdown`).
 */
import { apiRequestRefusal } from "../runtime/desktop-access.ts";

export function checkApiAccess(request: Request, env: Record<string, string | undefined> = process.env): Response | null {
	const pathname = new URL(request.url).pathname;
	if (pathname !== "/api" && !pathname.startsWith("/api/")) return null;
	const refusal = apiRequestRefusal(request, env);
	if (!refusal) return null;
	return Response.json(
		{ error: refusal },
		{ status: 403, headers: { "Cache-Control": "no-store" } },
	);
}
