/**
 * Real `@brainharness/client` driver for turn contention simulation.
 *
 * Drives concurrent `POST /api/chat`, `GET /api/chats/:id/stream`, and
 * `POST /api/activity/abort` against the real BrainHarness server and records
 * every HTTP status and terminal SSE frame.
 */
import { createClient, readSse } from "@brainharness/client";

export interface TurnClientSnap {
	chatId: string | null;
	inFlight: number;
	unexpectedStatuses: number[];
	acceptedStarts: number;
	conflicts409: number;
	abortOk: number;
	abort409: number;
	streamsStarted: number;
	streamsSettled: number;
	streamErrors: number;
}

export interface TurnClientApp {
	snapshot(): TurnClientSnap;
	ensureChat(): Promise<{ ok: boolean; chatId?: string }>;
	startTurn(): Promise<{ status: number }>;
	attachStream(): Promise<{ settled: boolean }>;
	abortTurn(): Promise<{ status: number }>;
	raceDoubleStart(): Promise<{ statuses: [number, number] }>;
	raceStartStreamAbort(): Promise<{ startStatus: number; abortStatus: number; settled: boolean }>;
	close(): void;
}

export function createTurnClient(opts: { serverUrl: string }): TurnClientApp {
	const api = createClient({ baseUrl: opts.serverUrl });
	const ac = new AbortController();

	let chatId: string | null = null;
	let inFlight = 0;
	const unexpectedStatuses: number[] = [];
	let acceptedStarts = 0;
	let conflicts409 = 0;
	let abortOk = 0;
	let abort409 = 0;
	let streamsStarted = 0;
	let streamsSettled = 0;
	let streamErrors = 0;

	const ensureChat = async () => {
		if (chatId) return { ok: true, chatId };
		inFlight += 1;
		try {
			const created = await api.chats.create({ payload: { title: "Contention Session" } }, { signal: ac.signal });
			chatId = created.id;
			return { ok: true, chatId };
		} catch {
			return { ok: false };
		} finally {
			inFlight -= 1;
		}
	};

	const startTurn = async () => {
		const id = chatId;
		if (!id) return { status: 0 };
		inFlight += 1;
		try {
			const res = await fetch(`${opts.serverUrl}/api/chat`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ chatId: id, input: { type: "text", text: "ping" } }),
				signal: ac.signal,
			});
			if (res.status === 202 || res.status === 200) acceptedStarts += 1;
			else if (res.status === 409) conflicts409 += 1;
			else unexpectedStatuses.push(res.status);
			await res.text().catch(() => {});
			return { status: res.status };
		} catch {
			return { status: -1 };
		} finally {
			inFlight -= 1;
		}
	};

	const attachStream = async () => {
		const id = chatId;
		if (!id) return { settled: true };
		streamsStarted += 1;
		inFlight += 1;
		let sawSettled = false;
		try {
			const res = await fetch(`${opts.serverUrl}/api/chats/${encodeURIComponent(id)}/stream`, {
				headers: { accept: "text/event-stream" },
				signal: ac.signal,
			});
			if (res.status !== 200 || !res.body) {
				unexpectedStatuses.push(res.status);
				streamErrors += 1;
				return { settled: false };
			}
			for await (const msg of readSse(res.body)) {
				if (msg.data === "[DONE]") break;
				try {
					const parsed = JSON.parse(msg.data) as { type?: string };
					if (parsed.type === "turn-settled") sawSettled = true;
				} catch {
					// ignore non-JSON frames
				}
			}
			if (sawSettled) streamsSettled += 1;
			else streamErrors += 1;
			return { settled: sawSettled };
		} catch {
			if (!ac.signal.aborted) streamErrors += 1;
			return { settled: false };
		} finally {
			inFlight -= 1;
		}
	};

	const abortTurn = async () => {
		const id = chatId;
		if (!id) return { status: 0 };
		inFlight += 1;
		try {
			const res = await api.activity.abort.raw(
				{ payload: { kind: "turn", id } },
				{ signal: ac.signal },
			);
			if (res.status === 200) abortOk += 1;
			else if (res.status === 409) abort409 += 1;
			else unexpectedStatuses.push(res.status);
			await res.text().catch(() => {});
			return { status: res.status };
		} catch {
			return { status: -1 };
		} finally {
			inFlight -= 1;
		}
	};

	const raceDoubleStart = async (): Promise<{ statuses: [number, number] }> => {
		const [a, b] = await Promise.all([startTurn(), startTurn()]);
		return { statuses: [a.status, b.status] };
	};

	const raceStartStreamAbort = async () => {
		const [s, st, ab] = await Promise.all([startTurn(), attachStream(), abortTurn()]);
		return { startStatus: s.status, abortStatus: ab.status, settled: st.settled };
	};

	return {
		snapshot() {
			return {
				chatId,
				inFlight,
				unexpectedStatuses,
				acceptedStarts,
				conflicts409,
				abortOk,
				abort409,
				streamsStarted,
				streamsSettled,
				streamErrors,
			};
		},
		ensureChat,
		startTurn,
		attachStream,
		abortTurn,
		raceDoubleStart,
		raceStartStreamAbort,
		close() {
			ac.abort();
		},
	};
}
