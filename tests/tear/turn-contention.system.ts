/**
 * Deterministic multi-host Tear simulation: BrainHarness turn contention.
 *
 * Exercises concurrent `POST /api/chat`, `GET /api/chats/:id/stream`, and
 * `POST /api/activity/abort` against the real BrainHarness turn-liveness
 * registry, running-turn registry, and Effect HttpApi router under randomized
 * network schedules.
 *
 * Invariants verified at global quiet:
 *   - At most one turn ran concurrently for the session (`maxConcurrent <= 1`).
 *   - Every accepted turn settled cleanly (`acceptedTurns === settledTurns`).
 *   - No dangling `turnInFlight` or running handle remains.
 *   - Every HTTP status was legal (`200`/`202` or `409` contention, zero 5xx).
 *   - Every attached SSE stream received `turn-settled` + `[DONE]`.
 */
import { type Choice, assert, choice, expect, test } from "@anomaly/tear/mbt";
import { type TurnClientAction, type TurnClientSnap, turnClientHost } from "./hosts/turn-client.ts";
import { type TurnServerSnap, turnServerHost } from "./hosts/turn-server.ts";

export type Act = { client: TurnClientAction };

export default test({
	id: "brainharness-turn-contention",
	description: "concurrent POST /api/chat, GET /api/chats/:id/stream, and POST /api/activity/abort maintain single-turn exclusivity and clean settle",
	maxSteps: 5,
	hosts: { client: turnClientHost, server: turnServerHost },
	links: { client: ["server"] },
	choices: (w): Choice<Act>[] => {
		const client = w.snapshots.client as TurnClientSnap;
		if (!client.chatId) {
			return [choice({ client: { kind: "ensureChat" } }, 1)];
		}
		return [
			choice({ client: { kind: "raceDoubleStart" } }, 4),
			choice({ client: { kind: "raceStartStreamAbort" } }, 4),
			choice({ client: { kind: "start" } }, 2),
			choice({ client: { kind: "stream" } }, 2),
			choice({ client: { kind: "abort" } }, 2),
		];
	},
	check(w) {
		const client = w.snapshots.client as TurnClientSnap;
		const server = w.snapshots.server as TurnServerSnap;

		expect(client.inFlight, "client-in-flight").toEqual(0);
		expect(client.unexpectedStatuses, "unexpected-http-statuses").toEqual([]);
		expect(client.streamErrors, "stream-errors").toEqual(0);
		expect(client.streamsSettled, "streams-settled").toEqual(client.streamsStarted);

		assert(
			server.maxConcurrent <= 1,
			"single-turn-exclusivity",
			`expected at most 1 concurrent turn, observed ${server.maxConcurrent}`,
		);
		expect(server.activeConcurrent, "active-concurrent").toEqual(0);
		expect(server.turnInFlight, "turn-in-flight").toEqual(false);
		expect(server.hasRunningHandle, "has-running-handle").toEqual(false);
		expect(server.settledTurns, "accepted-equals-settled").toEqual(server.acceptedTurns);
	},
});
