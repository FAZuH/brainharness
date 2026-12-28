import { defineConfig, globalIgnores } from "eslint/config";
import tsParser from "@typescript-eslint/parser";
import importPlugin from "eslint-plugin-import";

/**
 * Enforce the OpenCode-style client–server package DAG:
 *
 *   @brainharness/schema    -> never util, protocol, client, core, server, sdk, app, desktop
 *   @brainharness/util      -> only schema
 *   @brainharness/protocol  -> only schema
 *   @brainharness/client    -> only schema, protocol (promise root: zero effect)
 *   @brainharness/app       -> only schema, util, client (NEVER core, server, sdk, desktop runtime)
 *   @brainharness/core/agent -> never core/store or server
 */
export default defineConfig([
	globalIgnores([
		"node_modules/**",
		"dist/**",
		"data/**",
		"core-plugins/**",
		"plugins/**",
		"scripts/**",
		"tests/**",
		"packages/desktop/**",
		"packages/app/dist/**",
		"packages/client/src/promise/generated/**",
		"packages/client/src/effect/generated/**",
	]),
	{
		files: ["packages/**/*.{ts,tsx}"],
		languageOptions: {
			parser: tsParser,
			parserOptions: { ecmaVersion: "latest", sourceType: "module" },
		},
		plugins: { import: importPlugin },
		settings: {
			"import/resolver": { typescript: { alwaysTryTypes: true } },
		},
		rules: {
			"no-restricted-imports": [
				"error",
				{
					patterns: [],
				},
			],
		},
	},
	{
		files: ["packages/schema/src/**/*.{ts,tsx}"],
		rules: {
			"no-restricted-imports": [
				"error",
				{
					patterns: [
						{ group: ["node:*"], message: "@brainharness/schema must be browser-safe (no node:* imports)." },
						{
							group: ["@brainharness/util*", "@brainharness/protocol*", "@brainharness/client*", "@brainharness/core*", "@brainharness/server*", "@brainharness/sdk*", "@brainharness/app*"],
							message: "@brainharness/schema is the bottom layer and cannot import higher packages.",
						},
					],
				},
			],
		},
	},
	{
		files: ["packages/util/src/**/*.{ts,tsx}"],
		rules: {
			"no-restricted-imports": [
				"error",
				{
					patterns: [
						{ group: ["node:*"], message: "@brainharness/util must be browser-safe (no node:* imports)." },
						{
							group: ["@brainharness/protocol*", "@brainharness/client*", "@brainharness/core*", "@brainharness/server*", "@brainharness/sdk*", "@brainharness/app*"],
							message: "@brainharness/util may only depend on @brainharness/schema.",
						},
					],
				},
			],
		},
	},
	{
		files: ["packages/protocol/src/**/*.{ts,tsx}"],
		rules: {
			"no-restricted-imports": [
				"error",
				{
					patterns: [
						{ group: ["node:*"], message: "@brainharness/protocol must be browser-safe (no node:* imports)." },
						{
							group: ["@brainharness/util*", "@brainharness/client*", "@brainharness/core*", "@brainharness/server*", "@brainharness/sdk*", "@brainharness/app*"],
							message: "@brainharness/protocol may only depend on @brainharness/schema.",
						},
					],
				},
			],
		},
	},
	{
		files: ["packages/client/src/promise/**/*.{ts,tsx}"],
		rules: {
			"no-restricted-imports": [
				"error",
				{
					patterns: [
						{ group: ["effect", "effect/*"], message: "@brainharness/client Promise root must have zero Effect runtime dependency." },
						{ group: ["node:*"], message: "@brainharness/client must be browser-safe (no node:* imports)." },
						{
							group: ["@brainharness/util*", "@brainharness/core*", "@brainharness/server*", "@brainharness/sdk*", "@brainharness/app*"],
							message: "@brainharness/client may only depend on @brainharness/schema and @brainharness/protocol.",
						},
					],
				},
			],
		},
	},
	{
		files: ["packages/app/src/**/*.{ts,tsx}"],
		rules: {
			"no-restricted-imports": [
				"error",
				{
					patterns: [
						{ group: ["node:*"], message: "@brainharness/app must be browser-safe (no node:* imports)." },
						{ group: ["next", "next/*"], message: "Next.js has been removed from @brainharness/app." },
						{
							group: ["@brainharness/core*", "@brainharness/server*", "@brainharness/sdk*"],
							message: "@brainharness/app may only depend on @brainharness/schema, @brainharness/util, and @brainharness/client.",
						},
					],
				},
			],
		},
	},
	{
		files: ["packages/core/src/agent/**/*.{ts,tsx}"],
		rules: {
			"no-restricted-imports": [
				"error",
				{
					patterns: [
						{ group: ["@brainharness/server*", "@brainharness/sdk*", "@brainharness/app*"], message: "The agent layer cannot import server, sdk, or app." },
						{ group: ["**/store/*"], message: "The agent layer receives storage ports via injection, never importing store adapters." },
					],
				},
			],
		},
	},
]);
