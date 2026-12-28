import * as http from "node:http";
import { call } from "./http.mjs";

export const FAKE_MODEL_ID = "fake-tutor-1";
export const FAKE_REPLY_CHUNKS = ["Hello ", "from the ", "fake tutor!"];
export const FAKE_REPLY_TEXT = FAKE_REPLY_CHUNKS.join("");

/** A one-shot latch used to hold a fake provider response open until a test
 * releases it (or the server aborts the provider request). */
/** Wire the fake provider through the public API: connect the custom endpoint
 * (ETag/If-Match) and point every model slot at its model. */
export async function configureFakeProvider(base, fake, { modelId = FAKE_MODEL_ID } = {}) {
	const initial = await call(base, "GET", "/api/custom-provider");
	if (initial.status !== 200) throw new Error(`GET /api/custom-provider returned ${initial.status}`);
	const etag = initial.headers.get("etag");
	if (!etag) throw new Error("GET /api/custom-provider did not return an ETag");
	const connect = await call(base, "POST", "/api/custom-provider", {
		body: { baseUrl: fake.baseUrl, authMode: "keyless" },
		headers: { origin: base, "if-match": etag },
	});
	if (connect.status !== 200) {
		throw new Error(`POST /api/custom-provider returned ${connect.status}: ${connect.text}`);
	}
	const model = { provider: "custom", id: modelId };
	const models = await call(base, "PUT", "/api/settings/models", {
		body: { strong: { model }, cheap: { model }, vision: { model } },
		headers: { origin: base },
	});
	if (models.status !== 200) {
		throw new Error(`PUT /api/settings/models returned ${models.status}: ${models.text}`);
	}
}

/** Wait for the server to abort a fake provider request, bounded so a server
 * that ignores abort fails the test instead of hanging it. */
export function waitForAbort(record, timeoutMs = 5_000) {
	if (record.abortedFlag) return Promise.resolve();
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => {
			reject(new Error(`fake AI request ${record.index} was not aborted within ${timeoutMs}ms`));
		}, timeoutMs);
		record.aborted.then(() => {
			clearTimeout(timer);
			resolve();
		});
	});
}

export function createGate() {
	let release;
	const promise = new Promise((resolve) => {
		release = resolve;
	});
	return { promise, release };
}

function readJsonBody(req) {
	return new Promise((resolve, reject) => {
		const chunks = [];
		req.on("data", (chunk) => chunks.push(chunk));
		req.on("end", () => {
			const text = Buffer.concat(chunks).toString("utf8");
			if (!text) {
				resolve({});
				return;
			}
			try {
				resolve(JSON.parse(text));
			} catch (error) {
				reject(error);
			}
		});
		req.on("error", reject);
	});
}

/**
 * Local OpenAI-compatible fake provider for black-box contract tests.
 *
 * GET  /v1/models            -> one model (FAKE_MODEL_ID by default)
 * POST /v1/chat/completions  -> streaming SSE chunks or non-stream JSON
 *
 * Each chat request consumes the next queued script (server.enqueue(spec)),
 * falling back to the default chunks. A script may hold the response open
 * with a gate so tests can observe live frames, reconnect, or abort without
 * fixed sleeps:
 *   { chunks, gate, gateAfter, stream, status, body }
 * `gateAfter` is the number of content chunks sent before awaiting the gate
 * (default: 1 when a gate is present, otherwise all chunks).
 */
export async function startFakeAiServer(options = {}) {
	const modelId = options.modelId ?? FAKE_MODEL_ID;
	const defaultChunks = options.chunks ?? FAKE_REPLY_CHUNKS;
	const state = {
		modelRequests: 0,
		chatRequests: 0,
		requests: [],
		aborted: 0,
	};
	const scripts = [];
	const requestWaiters = [];
	let seq = 0;

	const server = http.createServer((req, res) => {
		void (async () => {
			const url = new URL(req.url ?? "/", "http://127.0.0.1");

			if (req.method === "GET" && url.pathname === "/v1/models") {
				state.modelRequests += 1;
				res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
				res.end(
					JSON.stringify({
						object: "list",
						data: [
							{
								id: modelId,
								object: "model",
								owned_by: "brainharness-contract",
								context_length: 32_768,
								max_output_tokens: 4_096,
							},
						],
					}),
				);
				return;
			}

			if (req.method === "POST" && url.pathname === "/v1/chat/completions") {
				const body = await readJsonBody(req).catch(() => ({}));
				const spec = scripts.shift() ?? {};
				const index = state.chatRequests;
				state.chatRequests += 1;
				const id = `chatcmpl-contract-${++seq}`;
				const created = Math.floor(Date.now() / 1000);
				const model = typeof body.model === "string" ? body.model : modelId;

				let closedResolve;
				const closed = new Promise((resolve) => {
					closedResolve = resolve;
				});
				let abortedResolve;
				const aborted = new Promise((resolve) => {
					abortedResolve = resolve;
				});
				let abortedFlag = false;
				res.on("close", () => {
					if (!res.writableEnded) {
						abortedFlag = true;
						state.aborted += 1;
						abortedResolve();
					}
					closedResolve();
				});

				const record = {
					index,
					body,
					closed,
					aborted,
					get abortedFlag() {
						return abortedFlag;
					},
				};
				state.requests.push(record);
				for (const waiter of requestWaiters.splice(0)) {
					if (waiter.index === index) waiter.resolve(record);
					else requestWaiters.push(waiter);
				}

				if (spec.status && spec.status >= 400) {
					res.writeHead(spec.status, { "content-type": "application/json; charset=utf-8" });
					res.end(JSON.stringify(spec.body ?? { error: `fake provider error ${spec.status}` }));
					return;
				}

				const chunks = spec.chunks ?? defaultChunks;
				const wantsStream = spec.stream ?? body.stream !== false;

				if (!wantsStream) {
					res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
					res.end(
						JSON.stringify({
							id,
							object: "chat.completion",
							created,
							model,
							choices: [
								{
									index: 0,
									message: { role: "assistant", content: chunks.join("") },
									finish_reason: "stop",
								},
							],
							usage: { prompt_tokens: 16, completion_tokens: 8, total_tokens: 24 },
						}),
					);
					return;
				}

				res.writeHead(200, {
					"content-type": "text/event-stream; charset=utf-8",
					"cache-control": "no-cache, no-transform",
					connection: "keep-alive",
				});
				res.flushHeaders?.();

				const send = (payload) => {
					if (!res.writableEnded && !res.destroyed) {
						res.write(`data: ${JSON.stringify(payload)}\n\n`);
					}
				};
				const waitGate = async () => {
					if (!spec.gate) return true;
					await Promise.race([spec.gate.promise, closed]);
					return !res.destroyed && !res.writableEnded;
				};
				const gateAfter = spec.gateAfter ?? (spec.gate ? 1 : chunks.length);

				for (let i = 0; i < chunks.length; i += 1) {
					if (spec.gate && i === gateAfter) {
						if (!(await waitGate())) return;
					}
					const delta = i === 0 ? { role: "assistant", content: chunks[i] } : { content: chunks[i] };
					send({
						id,
						object: "chat.completion.chunk",
						created,
						model,
						choices: [{ index: 0, delta, finish_reason: null }],
					});
				}
				if (spec.gate && gateAfter >= chunks.length) {
					if (!(await waitGate())) return;
				}

				send({
					id,
					object: "chat.completion.chunk",
					created,
					model,
					choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
					usage: { prompt_tokens: 16, completion_tokens: 8, total_tokens: 24 },
				});
				if (!res.writableEnded && !res.destroyed) {
					res.write("data: [DONE]\n\n");
					res.end();
				}
				return;
			}

			res.writeHead(404, { "content-type": "application/json; charset=utf-8" });
			res.end(JSON.stringify({ error: `Unexpected fake AI request: ${req.method} ${url.pathname}` }));
		})().catch((error) => {
			if (!res.headersSent) {
				res.writeHead(500, { "content-type": "application/json; charset=utf-8" });
				res.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
			} else if (!res.writableEnded && !res.destroyed) {
				res.end();
			}
		});
	});

	await new Promise((resolve, reject) => {
		server.once("error", reject);
		server.listen(0, "127.0.0.1", () => {
			server.off("error", reject);
			resolve();
		});
	});
	const address = server.address();
	const port = typeof address === "object" && address ? address.port : 0;
	const baseUrl = `http://127.0.0.1:${port}/v1`;

	return {
		baseUrl,
		state,
		enqueue(spec) {
			scripts.push(spec);
		},
		reset() {
			scripts.length = 0;
		},
		waitForChatRequest(index = 0, timeoutMs = 10_000) {
			if (state.requests[index]) return Promise.resolve(state.requests[index]);
			return new Promise((resolve, reject) => {
				const timer = setTimeout(() => {
					reject(new Error(`timed out waiting for fake AI chat request ${index}`));
				}, timeoutMs);
				requestWaiters.push({
					index,
					resolve: (record) => {
						clearTimeout(timer);
						resolve(record);
					},
				});
			});
		},
		close() {
			return new Promise((resolve) => {
				let settled = false;
				let timer;
				const done = () => {
					if (settled) return;
					settled = true;
					clearTimeout(timer);
					resolve();
				};
				timer = setTimeout(done, 2_000);
				timer.unref?.();
				server.closeAllConnections?.();
				server.close(done);
			});
		},
	};
}
