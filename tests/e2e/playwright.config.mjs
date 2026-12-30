import { defineConfig } from "@playwright/test";
import * as path from "node:path";

export default defineConfig({
	testDir: import.meta.dirname,
	outputDir: path.join(import.meta.dirname, "..", "..", "test-results", "e2e"),
	globalSetup: path.join(import.meta.dirname, "global-setup.mjs"),
	reporter: [["list"], [path.join(import.meta.dirname, "count-reporter.mjs")]],
	fullyParallel: true,
	workers: 3,
	retries: 0,
	timeout: 60_000,
	expect: { timeout: 10_000 },
});
