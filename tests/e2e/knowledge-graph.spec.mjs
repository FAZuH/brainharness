import { expect, test } from "./fixtures.mjs";

test.use({ seed: "golden" });

test("the chains table lists the saved graph by source", async ({ page }) => {
	await page.goto("/");
	await page.getByRole("button", { name: "Chains" }).click();

	await expect(page.getByText("204 chains · 278 nodes")).toBeVisible();
	await expect(page.getByRole("button", { name: "learn database", exact: true })).toBeVisible();
});

test("node search says when nothing matches", async ({ page }) => {
	await page.goto("/");
	const search = page.getByRole("textbox", { name: "Search nodes" });
	await search.fill("zzqx-no-such-node");
	await expect(page.getByText("No matching nodes.")).toBeVisible();

	await search.fill("Information Principle");
	await expect(page.getByText("No matching nodes.")).toBeHidden();
});
