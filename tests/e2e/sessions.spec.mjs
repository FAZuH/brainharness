import { expect, test } from "./fixtures.mjs";

test.use({ seed: "golden" });

const session = (page) => page.getByRole("button", { name: /^test session\. ask a few/ });
const other = (page) => page.getByRole("button", { name: /^test session, no probing/ });

test("opening a saved session shows its transcript", async ({ page }) => {
	await page.goto("/");
	await session(page).click();

	await expect(page.getByRole("log")).toContainText("three load-bearing features");
});

test("renaming a session from its menu survives a reload", async ({ page, request }) => {
	await page.goto("/");
	await session(page).click({ button: "right" });
	await page.getByRole("button", { name: "Rename", exact: true }).click();
	await page.getByRole("textbox", { name: "Rename session" }).fill("Knowledge tracing – récap");
	await page.getByRole("textbox", { name: "Rename session" }).press("Enter");
	await expect(page.getByRole("button", { name: /^Knowledge tracing – récap/ })).toBeVisible();

	await page.reload();
	await expect(page.getByRole("button", { name: /^Knowledge tracing – récap/ })).toBeVisible();
	const { chats } = await (await request.get("/api/chats")).json();
	expect(chats.map((chat) => chat.title)).toContain("Knowledge tracing – récap");
});

test("deleting a session removes only that session", async ({ page, request }) => {
	await page.goto("/");
	const before = (await (await request.get("/api/chats")).json()).chats;
	await session(page).click({ button: "right" });
	await page.getByRole("button", { name: "Delete…" }).click();
	await page.getByRole("dialog").getByRole("button", { name: /^Delete/ }).click();
	await expect(session(page)).toBeHidden();

	await page.reload();
	await expect(other(page)).toBeVisible();
	await expect(session(page)).toBeHidden();
	const after = (await (await request.get("/api/chats")).json()).chats;
	expect(after).toHaveLength(before.length - 1);
});
