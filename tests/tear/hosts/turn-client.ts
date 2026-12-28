/** Tear Node host wrapping the turn-contention client. */
import { js } from "@anomaly/tear/host/js";
import type { TurnClientApp, TurnClientSnap } from "../app/turn-client.ts";

export type { TurnClientSnap };

export type TurnClientAction =
	| { kind: "ensureChat" }
	| { kind: "start" }
	| { kind: "stream" }
	| { kind: "abort" }
	| { kind: "raceDoubleStart" }
	| { kind: "raceStartStreamAbort" };

export const turnClientHost = js<TurnClientApp, TurnClientAction, TurnClientSnap>({
	engine: "node",
	keepModules: true,
	preload: [new URL("../ts-preload.mjs", import.meta.url)],
	start: async (ctx) =>
		(await import("../app/turn-client.ts")).createTurnClient({
			serverUrl: ctx.urls["server"]!,
		}),
	act: (app, action) => {
		switch (action.kind) {
			case "ensureChat":
				return app.ensureChat();
			case "start":
				return app.startTurn();
			case "stream":
				return app.attachStream();
			case "abort":
				return app.abortTurn();
			case "raceDoubleStart":
				return app.raceDoubleStart();
			case "raceStartStreamAbort":
				return app.raceStartStreamAbort();
		}
	},
	observe: (app) => app.snapshot(),
	stop: (app) => app.close(),
});

export default turnClientHost;
