import * as http from "node:http";
import * as https from "node:https";
import { assertJsonResponse } from "./normalize.mjs";

const DEFAULT_TIMEOUT_MS = 10_000;

export function baseUrl() {
	const value = process.env.CONTRACT_BASE_URL;
	if (!value) throw new Error("CONTRACT_BASE_URL is not set; run via tests/contract/run.mjs");
	return value.replace(/\/+$/, "");
}

export async function request(url, init = {}) {
	const { timeoutMs = DEFAULT_TIMEOUT_MS, signal, ...rest } = init;
	const response = await fetch(url, {
		...rest,
		signal: signal ?? AbortSignal.timeout(timeoutMs),
	});
	const text = await response.text();
	let body;
	if (text) {
		try {
			body = JSON.parse(text);
		} catch {
			body = undefined;
		}
	}
	return { status: response.status, headers: response.headers, text, body };
}

export function call(base, method, pathname, { body, headers = {}, raw = false } = {}) {
	const init = { method, headers: { ...headers } };
	if (body !== undefined) {
		if (raw) init.body = body;
		else {
			init.body = typeof body === "string" ? body : JSON.stringify(body);
			if (!init.headers["content-type"]) init.headers["content-type"] = "application/json";
		}
	}
	return request(`${base}${pathname}`, init);
}

export async function getJson(base, pathname, options) {
	const response = await call(base, "GET", pathname, options);
	assertJsonResponse(response);
	return response.body;
}

export function rawRequest(base, options = {}) {
	const url = new URL(base);
	const lib = url.protocol === "https:" ? https : http;
	const method = options.method ?? "GET";
	const headers = { ...(options.headers ?? {}) };
	const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
	return new Promise((resolve, reject) => {
		const req = lib.request(
			{
				hostname: url.hostname,
				port: url.port || (url.protocol === "https:" ? 443 : 80),
				path: options.path ?? "/",
				method,
				headers,
			},
			(res) => {
				const chunks = [];
				res.on("data", (chunk) => chunks.push(chunk));
				res.on("end", () => {
					req.setTimeout(0);
					if (options.end === false) req.destroy();
					const text = Buffer.concat(chunks).toString("utf8");
					let body;
					if (text) {
						try {
							body = JSON.parse(text);
						} catch {
							body = undefined;
						}
					}
					resolve({ status: res.statusCode, headers: res.headers, text, body });
				});
			},
		);
		req.on("error", reject);
		req.setTimeout(timeoutMs, () => req.destroy(new Error("request timed out")));
		if (options.body !== undefined) req.write(options.body);
		if (options.end !== false) req.end();
	});
}
