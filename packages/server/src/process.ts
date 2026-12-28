/**
 * ServerProcess — Node HTTP listener backed by the Effect `HttpApi` router,
 * static SPA + theme-boot injector, access guard, and graceful shutdown.
 *
 * Mirrors `@opencode/server/process`.
 */
export * as ServerProcess from "./process.ts";

import * as fs from "node:fs";
import * as path from "node:path";
import * as http from "node:http";
import { Readable } from "node:stream";
import { Effect, ManagedRuntime, Layer } from "effect";
import { PATHS } from "@brainharness/core/config";
import { ServerFetch, type ServerFetchOptions } from "./fetch.ts";
import { initializeServerRuntime } from "./routes.ts";

export interface ListenOptions extends ServerFetchOptions {
	hostname?: string;
	port?: number;
	signalHandlers?: boolean;
}

export interface RunningServer {
	readonly url: string;
	readonly hostname: string;
	readonly port: number;
	readonly server: http.Server;
	close(): Promise<void>;
}

/** Resolve default built SPA directory in dev workspace or curated `dist/server/`. */
export function resolveDefaultStaticDir(): string | undefined {
	const explicit = process.env.LH_STATIC_DIR;
	if (explicit) return path.resolve(explicit);
	const bundled = path.join(PATHS.root, "web");
	if (fs.existsSync(path.join(bundled, "index.html"))) return bundled;
	const workspaceApp = path.join(PATHS.root, "packages", "app", "dist");
	if (fs.existsSync(path.join(workspaceApp, "index.html"))) return workspaceApp;
	return undefined;
}

function resolveFallbackDirs(): string[] {
	const dirs: string[] = [];
	const distPublic = path.join(PATHS.root, "dist", "plugin-authoring", "public");
	if (fs.existsSync(distPublic)) dirs.push(distPublic);
	const rootPublic = path.join(PATHS.root, "public");
	if (fs.existsSync(rootPublic)) dirs.push(rootPublic);
	const serverWeb = path.join(PATHS.root, "web");
	if (fs.existsSync(serverWeb)) dirs.push(serverWeb);
	const appPublic = path.join(PATHS.root, "packages", "app", "public");
	if (fs.existsSync(appPublic)) dirs.push(appPublic);
	return dirs;
}

async function toWebRequest(req: http.IncomingMessage, baseOrigin: string): Promise<Request> {
	const headers = new Headers();
	for (const [k, v] of Object.entries(req.headers)) {
		if (v === undefined) continue;
		if (Array.isArray(v)) {
			for (const item of v) headers.append(k, item);
		} else {
			headers.set(k, v);
		}
	}
	const method = (req.method ?? "GET").toUpperCase();
	const url = new URL(req.url ?? "/", baseOrigin);
	const hasBody = method !== "GET" && method !== "HEAD";
	const controller = new AbortController();
	req.on("aborted", () => controller.abort(new Error("Request aborted by client")));
	req.on("close", () => {
		if (!req.readableEnded && !req.complete) controller.abort(new Error("Client disconnected"));
	});
	const init: RequestInit & { duplex?: "half" } = {
		method,
		headers,
		signal: controller.signal,
	};
	if (hasBody) {
		init.body = Readable.toWeb(req) as unknown as ReadableStream<Uint8Array>;
		init.duplex = "half";
	}
	return new Request(url, init);
}

async function sendWebResponse(res: http.ServerResponse, response: Response, req: http.IncomingMessage): Promise<void> {
	const headers: Record<string, string | string[]> = {};
	response.headers.forEach((value, key) => {
		const existing = headers[key];
		if (existing === undefined) headers[key] = value;
		else if (Array.isArray(existing)) existing.push(value);
		else headers[key] = [existing, value];
	});
	res.writeHead(response.status, response.statusText, headers);
	const ct = response.headers.get("content-type") ?? "";
	if (ct.includes("text/event-stream") || ct.includes("application/x-ndjson")) {
		res.flushHeaders();
	}

	if (!response.body || (req.method ?? "GET").toUpperCase() === "HEAD") {
		res.end();
		return;
	}

	const reader = response.body.getReader();
	const onClose = () => {
		void reader.cancel().catch(() => {});
	};
	res.once("close", onClose);
	try {
		while (true) {
			const { value, done } = await reader.read();
			if (done) break;
			if (res.writableEnded || res.destroyed) break;
			const ok = res.write(value);
			if (!ok) {
				await new Promise<void>((resolve) => {
					res.once("drain", resolve);
					res.once("close", resolve);
				});
			}
		}
	} finally {
		res.off("close", onClose);
		reader.releaseLock();
		if (!res.writableEnded && !res.destroyed) res.end();
	}
}

export async function listen(options: ListenOptions = {}): Promise<RunningServer> {
	const hostname = options.hostname ?? process.env.HOSTNAME ?? "127.0.0.1";
	const port = options.port ?? Number(process.env.PORT ?? 3001);
	const staticDir = options.staticDir ?? resolveDefaultStaticDir();
	const fallbackDirs = options.fallbackDirs ?? resolveFallbackDirs();

	if (options.initializeRuntime !== false) {
		await Effect.runPromise(initializeServerRuntime);
	}

	const runtime = ManagedRuntime.make(
		Layer.effectContext(ServerFetch.build()),
	);
	const context = await runtime.contextEffect.pipe(Effect.runPromise);
	const handler = ServerFetch.serve(context, {
		staticDir,
		fallbackDirs,
		env: options.env,
	});

	let boundOrigin = `http://${hostname}:${port}`;
	const server = http.createServer((req, res) => {
		void (async () => {
			try {
				const request = await toWebRequest(req, boundOrigin);
				const response = await handler(request);
				await sendWebResponse(res, response, req);
			} catch (error) {
				if (!res.headersSent) {
					const message = error instanceof Error ? error.message : "Internal Server Error";
					res.writeHead(500, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
					res.end(JSON.stringify({ error: message }));
				} else if (!res.writableEnded && !res.destroyed) {
					res.end();
				}
			}
		})();
	});
	server.keepAliveTimeout = 60_000;
	server.headersTimeout = 65_000;

	await new Promise<void>((resolve, reject) => {
		server.once("error", reject);
		server.listen(port, hostname, () => {
			server.off("error", reject);
			resolve();
		});
	});

	const addr = server.address();
	const actualPort = typeof addr === "object" && addr ? addr.port : port;
	const hostForUrl = hostname.includes(":") ? `[${hostname}]` : hostname;
	boundOrigin = `http://${hostForUrl}:${actualPort}`;

	let closing: Promise<void> | undefined;
	const close = () => {
		if (closing) return closing;
		closing = (async () => {
			server.closeAllConnections?.();
			await new Promise<void>((resolve) => server.close(() => resolve()));
			await runtime.dispose();
		})();
		return closing;
	};

	if (options.signalHandlers) {
		const onSignal = () => {
			void close().finally(() => process.exit(0));
		};
		process.once("SIGINT", onSignal);
		process.once("SIGTERM", onSignal);
	}

	return { url: boundOrigin, hostname, port: actualPort, server, close };
}
