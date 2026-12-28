/**
 * Regenerates the Blood-shared data tables that are derived from external
 * sources: the per-model thinking-level table (from the pi-ai catalog) and
 * the reduced NFD slug map used by Blood's themeIdFromName.
 *
 * Run: npm run generate:blood-data
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai";
import { getBuiltinModels, getBuiltinProviders } from "@earendil-works/pi-ai/providers/all";

const ROOT = path.resolve(import.meta.dirname, "..");
const OUT = path.join(ROOT, "packages", "schema", "data");
fs.mkdirSync(OUT, { recursive: true });

const write = (name: string, value: unknown) => {
	fs.writeFileSync(path.join(OUT, name), `${JSON.stringify(value, null, "\t")}\n`);
};

const levels: Record<string, Record<string, string[]>> = {};
for (const provider of getBuiltinProviders()) {
	const byId: Record<string, string[]> = {};
	for (const model of getBuiltinModels(provider)) {
		byId[model.id] = getSupportedThinkingLevels(model);
	}
	levels[provider] = byId;
}
write("model-levels.json", levels);

const slugMap: Record<string, string> = {};
for (let cp = 128; cp <= 0x10ffff; cp++) {
	if (cp >= 0xd800 && cp <= 0xdfff) continue;
	const ch = String.fromCodePoint(cp);
	const s = ch.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
	if (s === "") slugMap[String(cp)] = "";
	else if (/[a-z0-9]/.test(s)) slugMap[String(cp)] = s;
}
write("theme-slug-map.json", slugMap);

console.log("wrote model-levels.json and theme-slug-map.json");
