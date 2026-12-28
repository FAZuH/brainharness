/**
 * Static SPA & public asset server (mirrors opencode's `web-ui.ts`).
 * Mounted OUTSIDE the `HttpApi` router so `/api/*` and `/openapi.json` stay
 * pure API routes and HTML document requests always receive `readThemeBoot()`
 * injection (`<html class style>` + `window.__LH_BOOT__`).
 */
import * as fs from "node:fs";
import * as path from "node:path";
import * as crypto from "node:crypto";
import { buildBootSeed, injectBootIntoHtml } from "../runtime/boot.ts";

const MIME: Record<string, string> = {
	".html": "text/html; charset=utf-8",
	".js": "text/javascript; charset=utf-8",
	".mjs": "text/javascript; charset=utf-8",
	".cjs": "text/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".json": "application/json; charset=utf-8",
	".svg": "image/svg+xml",
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".webp": "image/webp",
	".gif": "image/gif",
	".ico": "image/x-icon",
	".woff2": "font/woff2",
	".woff": "font/woff",
	".ttf": "font/ttf",
	".otf": "font/otf",
	".txt": "text/plain; charset=utf-8",
	".map": "application/json; charset=utf-8",
	".wasm": "application/wasm",
	".zip": "application/zip",
};

const API_PREFIX = "/api";
const STATIC_ASSET_PREFIXES = ["/assets/", "/fonts/", "/siwc/", "/worklets/", "/plugin-authoring/"];

export function isApiOrOpenApiPath(pathname: string): boolean {
	return pathname === API_PREFIX || pathname.startsWith("/api/") || pathname === "/openapi.json";
}

function safeResolve(root: string, requestPath: string): string | null {
	let decoded: string;
	try {
		decoded = decodeURIComponent(requestPath);
	} catch {
		return null;
	}
	if (decoded.includes("\0") || decoded.includes("\\")) return null;
	const resolved = path.resolve(root, "." + (decoded.startsWith("/") ? decoded : `/${decoded}`));
	const normalizedRoot = path.resolve(root);
	if (resolved !== normalizedRoot && !resolved.startsWith(normalizedRoot + path.sep)) return null;
	return resolved;
}

export interface StaticSpaOptions {
	/** Root directory holding built SPA (`index.html`, `assets/`, public files). */
	staticDir: string;
	/** Optional extra root for `/plugin-authoring/learnharness-plugins.zip` if staged outside `staticDir`. */
	fallbackDirs?: string[];
}

export function createStaticSpaHandler(options: StaticSpaOptions) {
	const roots = [options.staticDir, ...(options.fallbackDirs ?? [])].map((d) => path.resolve(d));
	const indexPath = path.join(roots[0]!, "index.html");

	return (request: Request): Response | null => {
		const url = new URL(request.url);
		if (isApiOrOpenApiPath(url.pathname)) return null;

		const method = request.method.toUpperCase();
		if (method !== "GET" && method !== "HEAD") {
			return new Response("Method Not Allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
		}

		// Try direct static file match across configured roots.
		if (url.pathname !== "/") {
			for (const root of roots) {
				const candidate = safeResolve(root, url.pathname);
				if (!candidate) return new Response("Bad Request", { status: 400 });
				if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
					const ext = path.extname(candidate).toLowerCase();
					const contentType = MIME[ext] ?? "application/octet-stream";
					const bytes = fs.readFileSync(candidate);
					const etag = `"${crypto.createHash("sha256").update(bytes).digest("hex").slice(0, 16)}"`;
					const isImmutable = url.pathname.startsWith("/assets/");
					const headers: Record<string, string> = {
						"Content-Type": contentType,
						"ETag": etag,
						"Cache-Control": isImmutable ? "public, max-age=31536000, immutable" : "no-cache",
						"X-Content-Type-Options": "nosniff",
					};
					if (request.headers.get("if-none-match") === etag) {
						return new Response(null, { status: 304, headers });
					}
					return new Response(method === "HEAD" ? null : bytes, { status: 200, headers });
				}
			}

			// Unknown file under static prefixes returns 404 (never index.html).
			if (STATIC_ASSET_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))) {
				return new Response("Not Found", { status: 404, headers: { "Cache-Control": "no-store" } });
			}
			// Explicit extension-bearing paths that aren't SPA routes also 404.
			const base = path.posix.basename(url.pathname);
			if (base.includes(".") && !url.pathname.startsWith("/chat/") && !url.pathname.startsWith("/plugins/")) {
				return new Response("Not Found", { status: 404, headers: { "Cache-Control": "no-store" } });
			}
		}

		// SPA fallback: inject fresh theme boot + window.__LH_BOOT__ on every HTML response.
		if (!fs.existsSync(indexPath)) {
			return new Response("SPA bundle not built yet (missing index.html)", {
				status: 503,
				headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
			});
		}
		const template = fs.readFileSync(indexPath, "utf8");
		const html = injectBootIntoHtml(template, buildBootSeed());
		return new Response(method === "HEAD" ? null : html, {
			status: 200,
			headers: {
				"Content-Type": "text/html; charset=utf-8",
				"Cache-Control": "no-store",
				"X-Content-Type-Options": "nosniff",
			},
		});
	};
}
