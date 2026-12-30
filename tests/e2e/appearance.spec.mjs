import { expect, test } from "./fixtures.mjs";

async function openAppearance(page) {
	await page.getByRole("button", { name: "Settings" }).click();
	await page.getByRole("button", { name: "Appearance" }).click();
}

const background = (page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);

test("a picked theme repaints the app and survives a reload", async ({ page }) => {
	await page.goto("/");
	const original = await background(page);
	await openAppearance(page);
	await page.getByRole("button", { name: "Catppuccin Latte light" }).click();
	await expect.poll(() => background(page)).not.toBe(original);
	const picked = await background(page);

	await page.reload();
	await expect.poll(() => background(page)).toBe(picked);
	await openAppearance(page);
	await expect(page.getByRole("button", { name: "Catppuccin Latte light", pressed: true })).toBeVisible();
});
