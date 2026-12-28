/**
 * Real `@brainharness/client` chat synchronization client for Tear simulation.
 *
 * Mirrors the app's notify-then-fetch model:
 * - Listens to `GET /api/events` SSE via `client.events.stream()`.
 * - Debounces `chats-changed` notifications into `GET /api/chats` refreshes.
 * - Executes `create`, `rename`, and `delete` via the real Promise client.
 *
 * Planted bug `stale-response-clobbers-rename`:
 * When two `GET /api/chats` refreshes overlap in flight, the buggy client
 * blindly overwrites its local chat map with whichever response lands last.
 * If an older list snapshot (captured before a rename/create/delete) arrives
 * after a newer snapshot, the local view reverts permanently until another
 * event arrives. The fixed client ignores out-of-order responses using a
 * monotonic request sequence number (`seq >= appliedSeq`).
 */
import { createClient, readSse } from "@brainharness/client";

export interface ChatClientOptions {
	readonly serverUrl: string;
	readonly bug?: string | null;
}

export interface ChatSummary {
	readonly id: string;
	readonly title: string;
}

export interface ChatClientApp {
	snapshot(): { chats: ChatSummary[]; inFlight: number; opsCompleted: number; staleDropped: number };
	create(title: string): Promise<{ ok: boolean; id?: string }>;
	rename(title: string): Promise<{ ok: boolean; id?: string; skipped?: boolean }>;
	remove(): Promise<{ ok: boolean; id?: string; skipped?: boolean }>;
	refresh(): Promise<{ ok: boolean; seq: number }>;
	close(): void;
}

export function createChatClient(opts: ChatClientOptions): ChatClientApp {
	const clobber = opts.bug === "stale-response-clobbers-rename";
	const api = createClient({ baseUrl: opts.serverUrl });
	const chats = new Map<string, string>();
	const abortController = new AbortController();

	let inFlight = 0;
	let opsCompleted = 0;
	let staleDropped = 0;
	let nextSeq = 0;
	let appliedSeq = 0;
	let stopped = false;
	let refreshTimer: ReturnType<typeof setTimeout> | null = null;
	let lastCreatedId: string | null = null;

	const applyList = (seq: number, items: ReadonlyArray<{ id: string; title: string }>) => {
		// BUG stale-response-clobbers-rename: blindly apply an older GET /api/chats
		// response after a newer write or fetch has already landed.
		if (!clobber && seq < appliedSeq) {
			staleDropped += 1;
			return;
		}
		appliedSeq = Math.max(appliedSeq, seq);
		chats.clear();
		for (const item of items) {
			chats.set(item.id, item.title);
		}
	};

	const applyChatTitle = (seq: number, id: string, title: string) => {
		if (!clobber && seq < appliedSeq) {
			staleDropped += 1;
			return;
		}
		appliedSeq = Math.max(appliedSeq, seq);
		chats.set(id, title);
	};

	const refresh = async (): Promise<{ ok: boolean; seq: number }> => {
		const seq = ++nextSeq;
		inFlight += 1;
		try {
			const res = await api.chats.list({ signal: abortController.signal });
			applyList(seq, res.chats);
			return { ok: true, seq };
		} catch {
			return { ok: false, seq };
		} finally {
			inFlight -= 1;
		}
	};

	const scheduleRefresh = () => {
		// Notify -> fetch immediately so SSE-triggered GET responses race in the
		// same virtual-time window as in-flight GET / PUT responses (instead of
		// waiting behind a timer that lets earlier responses drain first).
		void refresh();
	};

	async function listen(): Promise<void> {
		const res = await api.events.stream.raw({ signal: abortController.signal });
		if (!res.body) return;
		// Consume via the real readSse helper without passing `signal` directly to
		// work around the unhandled AbortError on `void reader.cancel(...)` in
		// packages/client/src/promise/sse.ts:45; aborting `abortController` still
		// closes the underlying fetch stream cleanly.
		for await (const msg of readSse(res.body)) {
			if (stopped) break;
			if (msg.event === "chats-changed") {
				scheduleRefresh();
			}
		}
	}
	void listen().catch(() => {});

	return {
		snapshot() {
			const list = [...chats.entries()]
				.map(([id, title]) => ({ id, title }))
				.sort((a, b) => a.id.localeCompare(b.id));
			return { chats: list, inFlight, opsCompleted, staleDropped };
		},
		async create(title: string) {
			inFlight += 1;
			try {
				const created = await api.chats.create({ payload: { title } }, { signal: abortController.signal });
				lastCreatedId = created.id;
				opsCompleted += 1;
				void refresh();
				return { ok: true, id: created.id };
			} catch {
				return { ok: false };
			} finally {
				inFlight -= 1;
			}
		},
		async rename(title: string) {
			const id = lastCreatedId ?? chats.keys().next().value;
			if (!id) return { ok: true, skipped: true };
			// Issue an overlapping GET /api/chats right alongside PUT /api/chats/:id
			// (mirroring an in-flight background/SSE refetch racing a user rename).
			// The server's PUT emits `chats-changed` in the same turn, which triggers
			// the follow-up SSE refresh. If the stale pre-rename GET lands last:
			//   - Fixed: dropped by `seq < appliedSeq` -> converges to `title`.
			//   - Bug (`stale-response-clobbers-rename`): overwrites back to old title!
			const staleSeq = ++nextSeq;
			const putSeq = ++nextSeq;
			inFlight += 2;
			void api.chats
				.list({ signal: abortController.signal })
				.then((res) => applyList(staleSeq, res.chats))
				.catch(() => {})
				.finally(() => {
					inFlight -= 1;
				});
			void api.chats
				.rename({ id, payload: { title } }, { signal: abortController.signal })
				.then((res) => {
					applyChatTitle(putSeq, id, res.title);
					opsCompleted += 1;
				})
				.catch(() => {})
				.finally(() => {
					inFlight -= 1;
				});
			return { ok: true, id };
		},
		async remove() {
			const id = lastCreatedId ?? chats.keys().next().value;
			if (!id) return { ok: true, skipped: true };
			inFlight += 1;
			try {
				await api.chats.delete({ id, mode: "preserve" }, { signal: abortController.signal });
				if (lastCreatedId === id) lastCreatedId = null;
				opsCompleted += 1;
				void refresh();
				return { ok: true, id };
			} catch {
				return { ok: false, id };
			} finally {
				inFlight -= 1;
			}
		},
		refresh,
		close() {
			stopped = true;
			if (refreshTimer !== null) {
				clearTimeout(refreshTimer);
				refreshTimer = null;
			}
			abortController.abort();
		},
	};
}
