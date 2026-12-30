import { test as base, expect } from "@playwright/test";
import * as fs from "node:fs";
import { connectFake, launch, serverKind, stop } from "../../.agents/skills/verify-brainharness/scripts/lib.mjs";

export { expect, connectFake };
export const SERVER = serverKind();
export const BLOOD = SERVER === "blood";

export const test = base.extend({
	seed: [undefined, { option: true }],
	app: async ({ seed }, use, testInfo) => {
		const app = await launch({ seed });
		try {
			await use(app);
			if (testInfo.status !== testInfo.expectedStatus) await testInfo.attach("server.log", { path: app.log });
		} finally {
			if (testInfo.status !== testInfo.expectedStatus && fs.existsSync(app.log)) console.log(fs.readFileSync(app.log, "utf8").slice(-2000));
			await stop(app.runDir);
		}
	},
	baseURL: async ({ app }, use) => use(app.url),
	page: async ({ page }, use) => {
		const errors = [];
		page.on("pageerror", (error) => errors.push(error.message));
		await page.route(
			(url) => url.hostname !== "127.0.0.1",
			(route) => route.abort(),
		);
		await use(page);
		expect(errors, "uncaught page errors").toEqual([]);
	},
});
