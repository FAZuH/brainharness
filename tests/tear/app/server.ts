/**
 * Real BrainHarness HTTP + SSE server wrapper for Tear deterministic simulation.
 * Runs the real `ServerProcess.listen` router (zero mocks) on an ephemeral
 * `LH_DATA_DIR`, serving `/api/chats`, `/api/chats/:id`, `/api/events`, etc.
 */
import { ServerProcess, type RunningServer } from "@brainharness/server/process";
import { listChats } from "@brainharness/server/runtime/index";

export interface ChatServerApp {
	readonly running: RunningServer;
	snapshot(): { chats: Array<{ id: string; title: string }> };
	close(): Promise<void>;
}

export async function startChatServer(): Promise<ChatServerApp> {
	const running = await ServerProcess.listen({
		hostname: "127.0.0.1",
		port: 0,
		initializeRuntime: false,
		signalHandlers: false,
	});
	return {
		running,
		snapshot() {
			const chats = listChats()
				.map((c) => ({ id: c.id, title: c.title }))
				.sort((a, b) => a.id.localeCompare(b.id));
			return { chats };
		},
		close() {
			return running.close();
		},
	};
}
