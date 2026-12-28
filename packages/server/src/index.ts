/**
 * Standalone BrainHarness HTTP server entrypoint.
 * Serves the Effect `HttpApi` (`/api/*`, `/openapi.json`) and, when built,
 * the static Vite SPA with per-request theme-boot injection.
 */
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { listen } from "./process.ts";

export * from "./api.ts";
export * from "./fetch.ts";
export * from "./process.ts";
export * from "./routes.ts";

const isMain = (() => {
	try {
		const entry = process.argv[1];
		if (!entry) return false;
		return path.resolve(fileURLToPath(import.meta.url)) === path.resolve(entry);
	} catch {
		return false;
	}
})();

if (isMain) {
	const running = await listen({ signalHandlers: true });
	console.log(`[brainharness-server] Listening on ${running.url}`);
}
