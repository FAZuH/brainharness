import { BLOOD, connectFake, expect, test } from "./fixtures.mjs";

const PROMPT = "Teach me how tides work";
const NO_TURN_RUNNER = "Blood: no model turn runner is wired, POST /api/chat answers 501";

async function startSession(page) {
	await page.goto("/");
	await page.getByRole("textbox", { name: "What do you want to learn?" }).fill(PROMPT);
	await page.getByRole("button", { name: "Start session" }).click();
	await expect(page.getByRole("button", { name: new RegExp(`^${PROMPT}`) }).first()).toBeVisible();
}

test("starting a session saves it and lists it in the sidebar", async ({ app, page, request }) => {
	await connectFake(app);
	await startSession(page);

	const { chats } = await (await request.get("/api/chats")).json();
	expect(chats.map((chat) => chat.title)).toEqual([PROMPT]);
});

test("the tutor's reply appears and is still there after a reload", async ({ app, page }) => {
	await connectFake(app);
	await startSession(page);
	test.fail(BLOOD, NO_TURN_RUNNER);
	await expect(page.getByRole("log")).toContainText("Hello from the fake tutor!");

	await page.reload();
	await expect(page.getByRole("log")).toContainText("Hello from the fake tutor!");
});
