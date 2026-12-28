/** Tear Node host wrapping the real `@brainharness/client` chat sync app. */
import { js } from "@anomaly/tear/host/js";
import type { ChatClientApp, ChatSummary } from "../app/client.ts";

export type ClientAction =
	| { kind: "create"; title: string }
	| { kind: "rename"; title: string }
	| { kind: "delete" }
	| { kind: "refresh" };

export interface ClientSnap {
	chats: ChatSummary[];
	inFlight: number;
	opsCompleted: number;
	staleDropped: number;
}

export const clientHost = js<ChatClientApp, ClientAction, ClientSnap>({
	engine: "node",
	keepModules: true,
	preload: [new URL("../ts-preload.mjs", import.meta.url)],
	start: async (ctx) =>
		(await import("../app/client.ts")).createChatClient({
			serverUrl: ctx.urls["server"]!,
			bug: ctx.bug,
		}),
	act: (app, action) => {
		switch (action.kind) {
			case "create":
				return app.create(action.title);
			case "rename":
				return app.rename(action.title);
			case "delete":
				return app.remove();
			case "refresh":
				return app.refresh();
		}
	},
	observe: (app) => app.snapshot(),
	stop: (app) => app.close(),
});

export default clientHost;
