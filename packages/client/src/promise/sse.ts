/**
 * Lightweight, zero-dependency SSE and NDJSON stream readers for the
 * Promise client (@brainharness/client).
 */

export interface SseMessage {
	event?: string;
	id?: string;
	data: string;
}

const MAX_EVENT_BYTES = 16 * 1024 * 1024;

export async function* readSse(
	body: ReadableStream<Uint8Array>,
	options?: { signal?: AbortSignal; onActivity?: () => void },
): AsyncGenerator<SseMessage, void, undefined> {
	const reader = body.getReader();
	const decoder = new TextDecoder();
	let buffer = "";
	let event: string | undefined;
	let id: string | undefined;
	let dataLines: string[] = [];
	let dataBytes = 0;

	const flush = (): SseMessage | null => {
		if (dataLines.length === 0) {
			event = undefined;
			id = undefined;
			return null;
		}
		const message: SseMessage = {
			...(event !== undefined ? { event } : {}),
			...(id !== undefined ? { id } : {}),
			data: dataLines.join("\n"),
		};
		event = undefined;
		id = undefined;
		dataLines = [];
		dataBytes = 0;
		return message;
	};

	const abort = () => {
		void reader.cancel(options?.signal?.reason).catch(() => {});
	};
	options?.signal?.addEventListener("abort", abort, { once: true });

	try {
		while (true) {
			const { value, done } = await reader.read();
			if (done) break;
			options?.onActivity?.();
			buffer += decoder.decode(value, { stream: true });

			while (true) {
				const nl = buffer.indexOf("\n");
				if (nl === -1) break;
				let line = buffer.slice(0, nl);
				buffer = buffer.slice(nl + 1);
				if (line.endsWith("\r")) line = line.slice(0, -1);

				if (line === "") {
					const message = flush();
					if (message) yield message;
					continue;
				}
				if (line.startsWith(":")) continue;

				const colon = line.indexOf(":");
				const field = colon === -1 ? line : line.slice(0, colon);
				let fieldValue = colon === -1 ? "" : line.slice(colon + 1);
				if (fieldValue.startsWith(" ")) fieldValue = fieldValue.slice(1);

				if (field === "event") {
					event = fieldValue;
				} else if (field === "id") {
					id = fieldValue;
				} else if (field === "data") {
					dataBytes += fieldValue.length + 1;
					if (dataBytes > MAX_EVENT_BYTES) {
						throw new Error("SSE event exceeded maximum size (16 MiB)");
					}
					dataLines.push(fieldValue);
				}
			}
		}
		buffer += decoder.decode();
		if (buffer.length > 0) {
			let line = buffer;
			if (line.endsWith("\r")) line = line.slice(0, -1);
			if (line.startsWith("data:")) {
				let fieldValue = line.slice(5);
				if (fieldValue.startsWith(" ")) fieldValue = fieldValue.slice(1);
				dataLines.push(fieldValue);
			}
		}
		const tail = flush();
		if (tail) yield tail;
	} finally {
		options?.signal?.removeEventListener("abort", abort);
		reader.releaseLock();
	}
}

export async function* readNdjson<T = unknown>(
	body: ReadableStream<Uint8Array>,
	options?: { signal?: AbortSignal; onActivity?: () => void },
): AsyncGenerator<T, void, undefined> {
	const reader = body.getReader();
	const decoder = new TextDecoder();
	let buffer = "";

	const abort = () => {
		void reader.cancel(options?.signal?.reason).catch(() => {});
	};
	options?.signal?.addEventListener("abort", abort, { once: true });

	try {
		while (true) {
			const { value, done } = await reader.read();
			if (done) break;
			options?.onActivity?.();
			buffer += decoder.decode(value, { stream: true });

			while (true) {
				const nl = buffer.indexOf("\n");
				if (nl === -1) break;
				const line = buffer.slice(0, nl).trim();
				buffer = buffer.slice(nl + 1);
				if (!line) continue;
				yield JSON.parse(line) as T;
			}
		}
		const tail = (buffer + decoder.decode()).trim();
		if (tail) yield JSON.parse(tail) as T;
	} finally {
		options?.signal?.removeEventListener("abort", abort);
		reader.releaseLock();
	}
}
