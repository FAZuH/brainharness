import assert from "node:assert/strict";

function withTimeout(promise, timeoutMs, label) {
	let timer;
	const timeout = new Promise((_, reject) => {
		timer = setTimeout(() => reject(new Error(`timed out after ${timeoutMs}ms waiting for ${label}`)), timeoutMs);
	});
	return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function parseSseFrame(raw) {
	const lines = raw.split(/\r?\n/);
	const data = [];
	const comments = [];
	let event = null;
	for (const line of lines) {
		if (line.startsWith(":")) {
			comments.push(line.slice(1).trim());
		} else if (line.startsWith("event:")) {
			event = line.slice("event:".length).trim();
		} else if (line.startsWith("data:")) {
			data.push(line.slice("data:".length).replace(/^ /, ""));
		}
	}
	return {
		event,
		data: data.join("\n"),
		comment: comments.length ? comments.join("\n") : null,
		raw,
	};
}

class LineStream {
	constructor(responsePromise, controller, cleanup) {
		this.responsePromise = responsePromise;
		this.controller = controller;
		this.cleanup = cleanup;
		this.response = null;
		this.reader = null;
		this.decoder = new TextDecoder();
		this.buffer = "";
		this.done = false;
		this.pendingRead = null;
	}

	async headers(timeoutMs = 10_000) {
		if (!this.response) {
			this.response = await withTimeout(this.responsePromise, timeoutMs, "stream response headers");
			this.reader = this.response.body.getReader();
		}
		return this.response;
	}

	async readChunk(timeoutMs, label) {
		if (this.done) return false;
		if (!this.pendingRead) {
			this.pendingRead = this.reader.read();
			this.pendingRead.catch(() => {});
		}
		const { value, done } = await withTimeout(this.pendingRead, timeoutMs, label);
		this.pendingRead = null;
		if (done) {
			this.done = true;
			return false;
		}
		this.buffer += this.decoder.decode(value, { stream: true });
		return true;
	}

	async close() {
		this.done = true;
		if (this.reader) {
			try {
				await withTimeout(this.reader.cancel(), 2_000, "stream reader cancel");
			} catch {
				/* already closed or cancel stalled */
			}
		}
		try {
			this.controller.abort();
		} catch {
			/* already aborted */
		}
		this.cleanup?.();
	}
}

export class SseStream extends LineStream {
	async next(timeoutMs = 10_000) {
		if (this.done) return null;
		await this.headers(timeoutMs);
		for (;;) {
			const boundary = this.buffer.search(/\r?\n\r?\n/);
			if (boundary >= 0) {
				const match = this.buffer.slice(boundary).match(/^\r?\n\r?\n/);
				const raw = this.buffer.slice(0, boundary);
				this.buffer = this.buffer.slice(boundary + match[0].length);
				if (raw.trim() === "") continue;
				return parseSseFrame(raw);
			}
			if (!(await this.readChunk(timeoutMs, "SSE frame"))) {
				if (this.buffer.trim() !== "") {
					const raw = this.buffer;
					this.buffer = "";
					return parseSseFrame(raw);
				}
				return null;
			}
		}
	}

	async collectUntil(predicate, timeoutMs = 10_000) {
		const frames = [];
		for (;;) {
			const frame = await this.next(timeoutMs);
			if (frame === null) return frames;
			frames.push(frame);
			if (predicate(frame, frames)) return frames;
		}
	}

	async collectAll(timeoutMs = 10_000) {
		const frames = [];
		for (;;) {
			const frame = await this.next(timeoutMs);
			if (frame === null) return frames;
			frames.push(frame);
		}
	}
}

export class NdjsonStream extends LineStream {
	async next(timeoutMs = 10_000) {
		if (this.done) return null;
		await this.headers(timeoutMs);
		for (;;) {
			const newline = this.buffer.indexOf("\n");
			if (newline >= 0) {
				const line = this.buffer.slice(0, newline).replace(/\r$/, "");
				this.buffer = this.buffer.slice(newline + 1);
				if (line.trim() === "") continue;
				return JSON.parse(line);
			}
			if (!(await this.readChunk(timeoutMs, "NDJSON line"))) {
				const line = this.buffer.trim();
				this.buffer = "";
				return line ? JSON.parse(line) : null;
			}
		}
	}

	async collectUntil(predicate, timeoutMs = 10_000) {
		const items = [];
		for (;;) {
			const item = await this.next(timeoutMs);
			if (item === null) return items;
			items.push(item);
			if (predicate(item, items)) return items;
		}
	}

	async collectAll(timeoutMs = 10_000) {
		const items = [];
		for (;;) {
			const item = await this.next(timeoutMs);
			if (item === null) return items;
			items.push(item);
		}
	}
}

function openStream(base, pathname, { headers = {}, signal, method = "GET", body, accept = "text/event-stream" } = {}) {
	const controller = new AbortController();
	const onAbort = () => controller.abort();
	if (signal) {
		if (signal.aborted) controller.abort();
		else signal.addEventListener("abort", onAbort, { once: true });
	}
	const init = {
		method,
		headers: { accept, ...headers },
		signal: controller.signal,
	};
	if (body !== undefined) init.body = body;
	const responsePromise = fetch(`${base}${pathname}`, init);
	// A stream closed before its headers arrive rejects this promise; mark it
	// handled so callers that never await headers do not crash the process.
	responsePromise.catch(() => {});
	return { responsePromise, controller, cleanup: () => signal?.removeEventListener("abort", onAbort) };
}

export function openSse(base, pathname, options = {}) {
	const { responsePromise, controller, cleanup } = openStream(base, pathname, options);
	return new SseStream(responsePromise, controller, cleanup);
}

export function openNdjson(base, pathname, options = {}) {
	const { responsePromise, controller, cleanup } = openStream(base, pathname, {
		accept: "application/x-ndjson",
		...options,
	});
	return new NdjsonStream(responsePromise, controller, cleanup);
}

export function assertSseHeaders(response) {
	assert.equal(response.status, 200);
	assert.equal(response.headers.get("content-type"), "text/event-stream");
	assert.equal(response.headers.get("cache-control"), "no-cache, no-transform");
	assert.equal(response.headers.get("x-accel-buffering"), "no");
}

export function assertNdjsonHeaders(response) {
	assert.equal(response.status, 200);
	assert.equal(response.headers.get("content-type"), "application/x-ndjson; charset=utf-8");
	assert.equal(response.headers.get("cache-control"), "no-cache, no-transform");
}

export function parseSseData(frame) {
	return JSON.parse(frame.data);
}
