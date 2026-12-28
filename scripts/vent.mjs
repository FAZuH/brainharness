#!/usr/bin/env node
/**
 * vent.mjs — lightweight log for unrelated bugs, perf notes, or tech debt
 * noticed during the client–server split, without fixing them in-flight.
 *
 * Usage:
 *   node scripts/vent.mjs add --area <area> --file <path> --summary <text> [--details <text>]
 *   node scripts/vent.mjs list
 */
import * as fs from "node:fs";
import * as path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const FILE = path.join(ROOT, "vent-box.json");

function load() {
	if (!fs.existsSync(FILE)) return [];
	const raw = fs.readFileSync(FILE, "utf8").trim();
	return raw ? JSON.parse(raw) : [];
}

function save(items) {
	fs.writeFileSync(FILE, `${JSON.stringify(items, null, 2)}\n`, "utf8");
}

function parseFlags(args) {
	const out = {};
	for (let i = 0; i < args.length; i++) {
		const arg = args[i];
		if (!arg.startsWith("--")) continue;
		const key = arg.slice(2);
		const value = args[i + 1];
		if (value === undefined || value.startsWith("--")) {
			out[key] = true;
		} else {
			out[key] = value;
			i++;
		}
	}
	return out;
}

const [command = "list", ...rest] = process.argv.slice(2);

if (command === "add") {
	const flags = parseFlags(rest);
	if (!flags.area || !flags.file || !flags.summary) {
		console.error("Usage: node scripts/vent.mjs add --area <area> --file <path> --summary <text> [--details <text>]");
		process.exit(1);
	}
	const items = load();
	const entry = {
		id: `vent-${items.length + 1}`,
		timestamp: new Date().toISOString(),
		area: String(flags.area),
		file: String(flags.file),
		summary: String(flags.summary),
		...(flags.details ? { details: String(flags.details) } : {}),
	};
	items.push(entry);
	save(items);
	console.log(`Logged ${entry.id}: [${entry.area}] ${entry.summary}`);
} else if (command === "list") {
	const items = load();
	if (items.length === 0) {
		console.log("(vent-box.json is empty)");
	} else {
		for (const item of items) {
			console.log(`${item.id} [${item.area}] ${item.file}: ${item.summary}`);
		}
	}
} else {
	console.error(`Unknown command: ${command}. Use "add" or "list".`);
	process.exit(1);
}
