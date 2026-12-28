/**
 * Real BrainHarness HTTP server for turn-contention Tear simulation.
 *
 * Delegates every route (`/api/chats`, `/api/chats/:id`, `/api/chats/:id/stream`,
 * `/api/activity`, `/api/activity/abort`, `/api/events`) directly to the real
 * Effect `HttpApi` router via `ServerFetch`.
 *
 * For `POST /api/chat`, drives the real production turn-liveness and
 * running-turn registries (`beginTurn`, `registerTurn`, `endTurn`,
 * `unregisterTurn`) with a deterministic 15 ms simulated turn handle so no
 * external LLM API key is needed while testing real HTTP + SSE + abort races.
 */
import * as http from "node:http";
import { Readable } from "node:stream";
import { Effect, Layer, ManagedRuntime } from "effect";
import { ServerFetch } from "@brainharness/server/fetch";
import {
	beginTurn,
	endTurn,
	getChat,
	isTurnRunning,
	registerTurn,
	runningTurn,
	unregisterTurn,
} from "@brainharness/server/runtime/index";
import type { PiTurnHandle } from "@brainharness/server/runtime/pi/ui-stream";

export interface TurnServerSnap {
	chatId: string | null;
	turnInFlight: boolean;
	hasRunningHandle: boolean;
	acceptedTurns: number;
	rejected409: number;
	settledTurns: number;
	abortedTurns: number;
	activeConcurrent: number;
	maxConcurrent: number;
	streamAttachments: number;
}

export interface TurnServerApp {
	snapshot(): TurnServerSnap;
	close(): Promise<void>;
}

function makeSimulatedTurnHandle(chatId: string, onSettle: (aborted: boolean) => void): PiTurnHandle {
	const encoder = new TextEncoder();
	const log: string[] = [];
	const listeners = new Set<ReadableStreamDefaultController<Uint8Array>>();
	let settled = false;
	let timer: ReturnType<typeof setTimeout> | null = null;
	const owner = {};

	const push = (frame: string) => {
		log.push(frame);
		const bytes = encoder.encode(frame);
		for (const ctrl of [...listeners]) {
			try {
				ctrl.enqueue(bytes);
			} catch {
				listeners.delete(ctrl);
			}
		}
	};

	const settle = (aborted: boolean) => {
		if (settled) return;
		settled = true;
		if (timer !== null) {
			clearTimeout(timer);
			timer = null;
		}
		if (aborted) {
			push(`data: ${JSON.stringify({ type: "aborted" })}\n\n`);
		} else {
			push(`data: ${JSON.stringify({ type: "text-delta", text: "ok" })}\n\n`);
		}
		push(`data: ${JSON.stringify({ type: "turn-settled" })}\n\n`);
		push(`data: [DONE]\n\n`);
		for (const ctrl of [...listeners]) {
			try {
				ctrl.close();
			} catch {
				// already closed
			}
		}
		listeners.clear();
		endTurn(chatId, owner);
		unregisterTurn(chatId, handle);
		onSettle(aborted);
	};

	const handle: PiTurnHandle = {
		subscribe() {
			return new ReadableStream<Uint8Array>({
				start(controller) {
					for (const frame of log) {
						try {
							controller.enqueue(encoder.encode(frame));
						} catch {
							return;
						}
					}
					if (settled) {
						try {
							controller.close();
						} catch {
							// already closed
						}
						return;
					}
					listeners.add(controller);
				},
				cancel(controller) {
					// ReadableStream cancel passes reason, not controller; clean up via enqueue errors.
					void controller;
				},
			});
		},
		abort() {
			settle(true);
		},
	};

	if (!beginTurn(chatId, owner)) {
		throw new Error("beginTurn unexpectedly failed");
	}
	registerTurn(chatId, handle);
	push(`data: ${JSON.stringify({ type: "turn-started", chatId })}\n\n`);
	timer = setTimeout(() => settle(false), 15);
	return handle;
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
	const init: RequestInit & { duplex?: "half" } = { method, headers };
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

export async function startTurnServer(): Promise<TurnServerApp> {
	const runtime = ManagedRuntime.make(Layer.effectContext(ServerFetch.build()));
	const context = await runtime.contextEffect.pipe(Effect.runPromise);
	const apiHandler = ServerFetch.serve(context);

	let chatId: string | null = null;
	let acceptedTurns = 0;
	let rejected409 = 0;
	let settledTurns = 0;
	let abortedTurns = 0;
	let activeConcurrent = 0;
	let maxConcurrent = 0;
	let streamAttachments = 0;
	let boundOrigin = "http://127.0.0.1:0";

	const server = http.createServer((req, res) => {
		void (async () => {
			try {
				const request = await toWebRequest(req, boundOrigin);
				const url = new URL(request.url);
				const method = request.method.toUpperCase();

				if (method === "GET" && /^\/api\/chats\/[^/]+\/stream$/.test(url.pathname)) {
					streamAttachments += 1;
				}

				if (method === "POST" && url.pathname === "/api/chat") {
					const body = (await request.json().catch(() => null)) as { chatId?: unknown } | null;
					const targetId = typeof body?.chatId === "string" ? body.chatId : "";
					if (!targetId || !getChat(targetId)) {
						await sendWebResponse(res, Response.json({ error: "Unknown chat" }, { status: 404 }), req);
						return;
					}
					chatId = targetId;
					if (isTurnRunning(targetId)) {
						rejected409 += 1;
						await sendWebResponse(
							res,
							Response.json({ error: "A turn is already running for this session" }, { status: 409 }),
							req,
						);
						return;
					}
					acceptedTurns += 1;
					activeConcurrent += 1;
					if (activeConcurrent > maxConcurrent) maxConcurrent = activeConcurrent;
					makeSimulatedTurnHandle(targetId, (aborted) => {
						activeConcurrent -= 1;
						settledTurns += 1;
						if (aborted) abortedTurns += 1;
					});
					await sendWebResponse(
						res,
						Response.json({ ok: true, chatId: targetId, started: true }, { status: 202 }),
						req,
					);
					return;
				}

				const response = await apiHandler(request);
				if (method === "POST" && url.pathname === "/api/chats" && response.ok) {
					const cloned = (await response.clone().json().catch(() => null)) as { id?: string } | null;
					if (cloned?.id) chatId = cloned.id;
				}
				await sendWebResponse(res, response, req);
			} catch (err) {
				if (!res.headersSent) {
					const msg = err instanceof Error ? err.message : "Internal Server Error";
					res.writeHead(500, { "content-type": "application/json; charset=utf-8" });
					res.end(JSON.stringify({ error: msg }));
				} else if (!res.writableEnded && !res.destroyed) {
					res.end();
				}
			}
		})();
	});

	await new Promise<void>((resolve, reject) => {
		server.once("error", reject);
		server.listen(0, "127.0.0.1", () => {
			server.off("error", reject);
			resolve();
		});
	});
	const addr = server.address();
	const port = typeof addr === "object" && addr ? addr.port : 0;
	boundOrigin = `http://127.0.0.1:${port}`;

	return {
		snapshot() {
			return {
				chatId,
				turnInFlight: chatId ? isTurnRunning(chatId) : false,
				hasRunningHandle: chatId ? runningTurn(chatId) !== undefined : false,
				acceptedTurns,
				rejected409,
				settledTurns,
				abortedTurns,
				activeConcurrent,
				maxConcurrent,
				streamAttachments,
			};
		},
		async close() {
			if (chatId) {
				const h = runningTurn(chatId);
				h?.abort();
				endTurn(chatId);
				unregisterTurn(chatId);
			}
			server.closeAllConnections?.();
			await new Promise<void>((resolve) => server.close(() => resolve()));
			await runtime.dispose();
		},
	};
}
