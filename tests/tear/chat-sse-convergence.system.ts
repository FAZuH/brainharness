/**
 * Deterministic multi-host Tear simulation: BrainHarness chat CRUD + SSE convergence.
 *
 * Composes two real Node.js process hosts:
 *   - `server`: real `ServerProcess.listen` Effect HttpApi server + `/api/events` SSE
 *   - `client`: real `@brainharness/client` Promise client + `readSse` event listener
 *
 * Under randomized network/response orderings, the client issues `create`,
 * `rename`, `delete`, and overlapping `refresh` calls while listening to
 * `chats-changed` notifications. At global quiet, the client's synchronized
 * chat list MUST match the server's persisted chat store verbatim.
 */
import { type Choice, assert, choice, expect, test } from "@anomaly/tear/mbt";
import { type ClientAction, type ClientSnap, clientHost } from "./hosts/client.ts";
import { type ServerSnap, serverHost } from "./hosts/server.ts";

export type Act = { client: ClientAction };

export default test({
	id: "brainharness-chat-sse-convergence",
	description: "chat create/rename/delete on @brainharness/client converge with server via /api/events SSE",
	bug: "stale-response-clobbers-rename",
	maxSteps: 4,
	hosts: { client: clientHost, server: serverHost },
	links: { client: ["server"] },
	choices: (w): Choice<Act>[] => {
		const server = w.snapshots.server as ServerSnap;
		const options: Choice<Act>[] = [];
		if (server.chats.length === 0) {
			options.push(choice({ client: { kind: "create", title: "Alpha" } }, 4));
		} else {
			options.push(choice({ client: { kind: "rename", title: `Renamed-${w.step}` } }, 4));
			options.push(choice({ client: { kind: "refresh" } }, 3));
			options.push(choice({ client: { kind: "create", title: `Beta-${w.step}` } }, 2));
			options.push(choice({ client: { kind: "delete" } }, 1));
		}
		return options;
	},
	check(w) {
		const client = w.snapshots.client as ClientSnap;
		const server = w.snapshots.server as ServerSnap;
		expect(client.inFlight, "client-in-flight").toEqual(0);
		assert(
			client.chats.length === server.chats.length,
			"chat-count-converged",
			`expected ${server.chats.length} chats on client, saw ${client.chats.length}`,
		);
		expect(client.chats, "chat-list-converged").toEqual(server.chats);
	},
});
