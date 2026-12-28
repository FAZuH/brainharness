/** Tear Node host wrapping the real BrainHarness turn-contention server. */
import path from "node:path";
import { js } from "@anomaly/tear/host/js";
import type { TurnServerApp, TurnServerSnap } from "../app/turn-server.ts";

export type { TurnServerSnap };

export const turnServerHost = js<TurnServerApp, never, TurnServerSnap>({
	engine: "node",
	preload: [new URL("../ts-preload.mjs", import.meta.url)],
	env: (ctx) => ({
		LH_DATA_DIR: ctx.dataDir,
		LH_AUTH_FILE: path.join(ctx.dataDir, "auth.json"),
		LH_ALLOWED_HOSTS: "server.tear.test,server,127.0.0.1,localhost",
		LH_DESKTOP_SERVER: undefined,
		LH_DESKTOP_API_SECRET: undefined,
	}),
	start: async () => (await import("../app/turn-server.ts")).startTurnServer(),
	observe: (app) => app.snapshot(),
	stop: (app) => app.close(),
});

export default turnServerHost;
