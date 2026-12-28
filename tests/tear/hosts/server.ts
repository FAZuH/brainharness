/** Tear Node host wrapping the real BrainHarness HTTP/SSE server. */
import path from "node:path";
import { js } from "@anomaly/tear/host/js";
import type { ChatServerApp } from "../app/server.ts";

export interface ServerSnap {
	chats: Array<{ id: string; title: string }>;
}

export const serverHost = js<ChatServerApp, never, ServerSnap>({
	engine: "node",
	preload: [new URL("../ts-preload.mjs", import.meta.url)],
	env: (ctx) => ({
		LH_DATA_DIR: ctx.dataDir,
		LH_AUTH_FILE: path.join(ctx.dataDir, "auth.json"),
		LH_ALLOWED_HOSTS: "server.tear.test,server,127.0.0.1,localhost",
		LH_DESKTOP_SERVER: undefined,
		LH_DESKTOP_API_SECRET: undefined,
	}),
	start: async () => (await import("../app/server.ts")).startChatServer(),
	observe: (app) => app.snapshot(),
	stop: (app) => app.close(),
});

export default serverHost;
