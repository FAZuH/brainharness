import { getJson } from "./http.mjs";

/** Poll the durable record until the turn is no longer in flight. */
export async function waitForTurnSettled(base, chatId, timeoutMs = 10_000) {
	const deadline = Date.now() + timeoutMs;
	for (;;) {
		const detail = await getJson(base, `/api/chats/${chatId}`);
		if (!detail.turnInFlight) return detail;
		if (Date.now() > deadline) throw new Error(`turn for ${chatId} did not settle within ${timeoutMs}ms`);
		await new Promise((resolve) => setTimeout(resolve, 25));
	}
}
