import * as http from "node:http";

/**
 * Local OpenAI-compatible fake transcription server for the custom STT
 * contract cases. Accepts POST /audio/transcriptions (multipart form) and
 * replies with the next queued script:
 *   { status, body, rawBody }
 * Every request is recorded (headers + raw multipart text) so cases can
 * assert the uploaded WAV, model, response_format and language hint.
 */
export async function startFakeSttServer() {
	const state = { requests: [] };
	const scripts = [];

	const server = http.createServer((req, res) => {
		void (async () => {
			const url = new URL(req.url ?? "/", "http://127.0.0.1");
			if (req.method === "POST" && url.pathname === "/audio/transcriptions") {
				const chunks = [];
				for await (const chunk of req) chunks.push(chunk);
				const raw = Buffer.concat(chunks);
				const spec = scripts.shift() ?? {};
				state.requests.push({
					headers: req.headers,
					contentType: req.headers["content-type"] ?? "",
					raw,
					text: raw.toString("utf8"),
				});
				if (spec.status && spec.status >= 400) {
					res.writeHead(spec.status, { "content-type": "application/json; charset=utf-8" });
					res.end(JSON.stringify(spec.body ?? { error: `fake stt error ${spec.status}` }));
					return;
				}
				if (spec.rawBody !== undefined) {
					res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
					res.end(spec.rawBody);
					return;
				}
				res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
				res.end(JSON.stringify(spec.body ?? { text: "fake transcript" }));
				return;
			}
			res.writeHead(404, { "content-type": "application/json; charset=utf-8" });
			res.end(JSON.stringify({ error: `Unexpected fake STT request: ${req.method} ${url.pathname}` }));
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

	return {
		baseUrl: `http://127.0.0.1:${port}`,
		state,
		enqueue(spec) {
			scripts.push(spec);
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
