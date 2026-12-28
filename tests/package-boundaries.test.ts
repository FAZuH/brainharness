/**
 * Static package-boundary enforcement and built client-bundle hygiene check.
 *
 * Ensures lower-level packages never pull in Node built-ins or higher-layer
 * workspace packages, keeps `@brainharness/client` (promise surface) free of
 * Effect, and verifies `packages/app/src` (and built `packages/app/dist/` JS
 * chunks when present) stay decoupled from server/core/native dependencies.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

interface BoundaryRule {
	readonly dir: string;
	readonly forbidden: readonly string[];
}

const RULES: readonly BoundaryRule[] = [
	{
		dir: "packages/schema/src",
		forbidden: [
			"node:*",
			"@brainharness/util",
			"@brainharness/protocol",
			"@brainharness/client",
			"@brainharness/core",
			"@brainharness/server",
			"@brainharness/sdk",
			"@brainharness/app",
		],
	},
	{
		dir: "packages/util/src",
		forbidden: [
			"node:*",
			"@brainharness/protocol",
			"@brainharness/client",
			"@brainharness/core",
			"@brainharness/server",
			"@brainharness/sdk",
			"@brainharness/app",
		],
	},
	{
		dir: "packages/protocol/src",
		forbidden: [
			"node:*",
			"@brainharness/util",
			"@brainharness/client",
			"@brainharness/core",
			"@brainharness/server",
			"@brainharness/sdk",
			"@brainharness/app",
		],
	},
	{
		dir: "packages/client/src/promise",
		forbidden: [
			"effect",
			"effect/*",
			"node:*",
			"@brainharness/util",
			"@brainharness/core",
			"@brainharness/server",
			"@brainharness/sdk",
			"@brainharness/app",
		],
	},
	{
		dir: "packages/app/src",
		forbidden: [
			"node:*",
			"next",
			"next/*",
			"@brainharness/core",
			"@brainharness/server",
			"@brainharness/sdk",
		],
	},
];

const DIST_FORBIDDEN_SUBSTRINGS = [
	"packages/server",
	"packages/core",
	"@brainharness/core",
	"@brainharness/server",
	"sherpa-onnx",
	"resvg",
	"pdfjs-dist",
] as const;

function walkFiles(root: string, predicate: (filePath: string) => boolean): string[] {
	if (!fs.existsSync(root)) return [];
	const out: string[] = [];
	const stack = [root];
	while (stack.length > 0) {
		const current = stack.pop()!;
		for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
			const full = path.join(current, entry.name);
			if (entry.isDirectory()) {
				stack.push(full);
			} else if (entry.isFile() && predicate(full)) {
				out.push(full);
			}
		}
	}
	return out.sort();
}

/**
 * Strip single-line (`//`) and multi-line (`/* ... *\/`) comments while keeping
 * string literals intact so commented-out examples do not produce false positives.
 */
function stripComments(source: string): string {
	let result = "";
	let i = 0;
	const n = source.length;
	while (i < n) {
		const ch = source[i]!;
		const next = source[i + 1];
		if (ch === "/" && next === "/") {
			i += 2;
			while (i < n && source[i] !== "\n") i++;
			continue;
		}
		if (ch === "/" && next === "*") {
			i += 2;
			while (i < n && !(source[i] === "*" && source[i + 1] === "/")) {
				if (source[i] === "\n") result += "\n";
				i++;
			}
			i += 2;
			continue;
		}
		if (ch === "'" || ch === '"' || ch === "`") {
			const quote = ch;
			result += ch;
			i++;
			while (i < n) {
				const c = source[i]!;
				result += c;
				i++;
				if (c === "\\" && i < n) {
					result += source[i]!;
					i++;
					continue;
				}
				if (c === quote) break;
			}
			continue;
		}
		result += ch;
		i++;
	}
	return result;
}

const SPECIFIER_PATTERNS = [
	/\b(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']/g,
	/\bimport\s*\(\s*["']([^"']+)["']\s*\)/g,
	/\brequire\s*\(\s*["']([^"']+)["']\s*\)/g,
];

function extractImportSpecifiers(source: string): string[] {
	const stripped = stripComments(source);
	const found: string[] = [];
	for (const pattern of SPECIFIER_PATTERNS) {
		pattern.lastIndex = 0;
		for (let m = pattern.exec(stripped); m !== null; m = pattern.exec(stripped)) {
			if (m[1]) found.push(m[1]);
		}
	}
	return found;
}

function matchesPattern(specifier: string, pattern: string): boolean {
	if (pattern === "node:*") return specifier.startsWith("node:");
	if (pattern.endsWith("/*")) {
		const prefix = pattern.slice(0, -1); // keep trailing slash
		return specifier.startsWith(prefix);
	}
	return specifier === pattern || specifier.startsWith(`${pattern}/`);
}

describe("package boundaries", () => {
	for (const rule of RULES) {
		it(`${rule.dir} respects forbidden import boundaries`, () => {
			const absDir = path.join(REPO_ROOT, rule.dir);
			const files = walkFiles(absDir, (file) => file.endsWith(".ts") || file.endsWith(".tsx"));
			assert.ok(files.length > 0, `expected TypeScript files under ${rule.dir}`);

			const violations: string[] = [];
			for (const file of files) {
				const content = fs.readFileSync(file, "utf8");
				const specifiers = extractImportSpecifiers(content);
				for (const spec of specifiers) {
					const matched = rule.forbidden.find((pattern) => matchesPattern(spec, pattern));
					if (matched) {
						violations.push(`${path.relative(REPO_ROOT, file)}: imports "${spec}" (forbidden by ${matched})`);
					}
				}
			}

			assert.deepEqual(violations, [], `Boundary violations in ${rule.dir}:\n${violations.join("\n")}`);
		});
	}

	it("packages/app/dist JS chunks contain no server/core/native references when built", (t) => {
		const distDir = path.join(REPO_ROOT, "packages/app/dist");
		if (!fs.existsSync(distDir)) {
			t.skip("packages/app/dist is not built in this worktree");
			return;
		}
		const chunks = walkFiles(distDir, (file) => file.endsWith(".js") || file.endsWith(".mjs"));
		const violations: string[] = [];
		for (const chunk of chunks) {
			const content = fs.readFileSync(chunk, "utf8");
			for (const forbidden of DIST_FORBIDDEN_SUBSTRINGS) {
				if (content.includes(forbidden)) {
					violations.push(`${path.relative(REPO_ROOT, chunk)}: references "${forbidden}"`);
				}
			}
		}
		assert.deepEqual(violations, [], `Client bundle violations:\n${violations.join("\n")}`);
	});
});
