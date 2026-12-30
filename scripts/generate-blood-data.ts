/**
 * Regenerates the Blood-shared data tables that are derived from external
 * sources: the per-model thinking-level table and static client-safe model
 * catalog snapshot (from pi-ai's builtinProviders(), matching the old server's
 * piModels() collection — excludes google-ai-ultra), and the reduced NFD slug
 * map used by Blood's themeIdFromName.
 *
 * The embedded catalog data is derived from @earendil-works/pi-ai 1.10.0
 * (MIT License, Copyright (c) Mario Zechner). Full license text:
 * docs/licenses/pi-ai.txt
 *
 * Run: npm run generate:blood-data
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai";
import { builtinProviders } from "@earendil-works/pi-ai/providers/all";

const ROOT = path.resolve(import.meta.dirname, "..");
const OUT = path.join(ROOT, "packages", "schema", "data");
fs.mkdirSync(OUT, { recursive: true });

const write = (name: string, value: unknown) => {
	fs.writeFileSync(path.join(OUT, name), `${JSON.stringify(value, null, "\t")}\n`);
};

const levels: Record<string, Record<string, string[]>> = {};
for (const provider of builtinProviders()) {
	const byId: Record<string, string[]> = {};
	for (const model of provider.getModels()) {
		byId[model.id] = getSupportedThinkingLevels(model);
	}
	levels[provider.id] = byId;
}

// Providers whose turns the Blood server resolves: their rows also carry the
// wire fields of a full model. The catalog route emits only the fields above them.
const WIRE_PROVIDERS = new Set(["anthropic", "google", "openai"]);

const providers = [...builtinProviders()].sort((a, b) => a.id.localeCompare(b.id));
const catalog: Record<string, unknown[]> = {};
for (const provider of providers) {
	const models = [...provider.getModels()].sort((a, b) => a.id.localeCompare(b.id));
	const rows: unknown[] = [];
	for (const model of models) {
		rows.push({
			id: model.id,
			name: model.name,
			reasoning: model.reasoning,
			input: [...model.input],
			supportedLevels: getSupportedThinkingLevels(model),
			cost: {
				input: model.cost.input,
				output: model.cost.output,
				cacheRead: model.cost.cacheRead,
				cacheWrite: model.cost.cacheWrite,
				...(WIRE_PROVIDERS.has(provider.id) && model.cost.tiers ? { tiers: model.cost.tiers } : {}),
			},
			contextWindow: model.contextWindow,
			maxTokens: model.maxTokens,
			...(WIRE_PROVIDERS.has(provider.id) ? {
				api: model.api,
				baseUrl: model.baseUrl,
				thinkingLevelMap: model.thinkingLevelMap,
				headers: model.headers,
				compat: model.compat,
			} : {}),
		});
	}
	catalog[provider.id] = rows;
}
write("model-levels.json", levels);
write("model-catalog.json", catalog);

const slugMap: Record<string, string> = {};
for (let cp = 128; cp <= 0x10ffff; cp++) {
	if (cp >= 0xd800 && cp <= 0xdfff) continue;
	const ch = String.fromCodePoint(cp);
	const s = ch.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
	if (s === "") slugMap[String(cp)] = "";
	else if (/[a-z0-9]/.test(s)) slugMap[String(cp)] = s;
}
write("theme-slug-map.json", slugMap);

console.log("wrote model-levels.json, model-catalog.json, and theme-slug-map.json");
