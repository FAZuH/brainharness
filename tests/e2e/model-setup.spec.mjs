import { expect, test } from "./fixtures.mjs";

test("first-run setup connects a custom endpoint and saves a model for each tier", async ({ app, page, request }) => {
	await page.goto("/");
	await page.getByRole("button", { name: "Add a provider key" }).click();
	const setup = page.getByRole("dialog", { name: "Set up your models" });
	await setup.getByRole("button", { name: "Provider" }).click();
	await page.getByRole("button", { name: /^Custom endpoint/ }).click();
	await setup.getByRole("textbox", { name: "Custom endpoint base URL" }).fill(app.fakeUrl);
	await setup.getByRole("button", { name: "Connect", exact: true }).first().click();
	for (const tier of ["Strong", "Cheap", "Vision"]) {
		await setup.getByRole("button", { name: `${tier} model` }).click();
		await page.getByRole("button", { name: /fake-tutor-1/ }).last().click();
	}
	await setup.getByRole("button", { name: "Save models" }).click();
	await expect(setup).toBeHidden();

	const saved = await (await request.get("/api/settings")).json();
	expect(saved.settings.models.strong?.model).toEqual({ provider: "custom", id: "fake-tutor-1" });
	expect(saved.settings.models.cheap?.model).toEqual({ provider: "custom", id: "fake-tutor-1" });
	expect(saved.settings.models.vision?.model).toEqual({ provider: "custom", id: "fake-tutor-1" });
	await page.reload();
	await expect(page.getByRole("button", { name: "fake-tutor-1" })).toBeVisible();
	await expect(page.getByRole("button", { name: "Add a provider key" })).toBeHidden();
});
