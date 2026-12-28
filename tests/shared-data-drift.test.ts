import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import {
	BACKGROUND_MODEL_ROLES,
	CACHE_RETENTIONS,
	COMPACTION_THRESHOLD_FLOOR,
	CURRENT_SETTINGS_VERSION,
	DEFAULT_THINKING_ORDER,
	DISCLOSURES,
	DISCLOSURE_KINDS,
	EXTRACTION_CHUNK_TOKENS_FLOOR,
	FACTORY_SETTINGS,
	MODEL_SLOTS,
	ROLE_SLOT,
	TRANSCRIPT_WIDTH_MAX_REM,
	TRANSCRIPT_WIDTH_MIN_REM,
	TRANSCRIPT_WIDTH_STEP_REM,
} from "@brainharness/schema/settings";
import { BUILTIN_THEMES, COLOR_OVERRIDE_KEYS, THEME_COLOR_KEYS } from "@brainharness/schema/themes";
import { BATCH_DICTATION_LANGUAGES, DICTATION_ENGINES, DICTATION_LANGUAGES, GROQ_DICTATION_MODELS } from "@brainharness/schema/dictation";

const readData = (name: string) => JSON.parse(fs.readFileSync(path.resolve("packages/schema/data", name), "utf8"));

describe("shared schema data stays in sync with the TypeScript literals", () => {
	it("themes.json matches the theme constants", () => {
		const data = readData("themes.json");
		assert.deepEqual([...THEME_COLOR_KEYS], data.colorKeys);
		assert.deepEqual([...COLOR_OVERRIDE_KEYS], data.overrideKeys);
		assert.deepEqual(BUILTIN_THEMES, data.themes);
	});

	it("settings-defaults.json matches the settings constants", () => {
		const data = readData("settings-defaults.json");
		assert.equal(CURRENT_SETTINGS_VERSION, data.version);
		assert.deepEqual([...BACKGROUND_MODEL_ROLES], data.backgroundModelRoles);
		assert.deepEqual([...MODEL_SLOTS], data.modelSlots);
		assert.deepEqual([...DEFAULT_THINKING_ORDER], data.defaultThinkingOrder);
		assert.deepEqual([...CACHE_RETENTIONS], data.cacheRetentions);
		assert.deepEqual(ROLE_SLOT, data.roleSlot);
		assert.deepEqual(DISCLOSURES, data.disclosures);
		assert.deepEqual(DISCLOSURE_KINDS, Object.keys(data.disclosures));
		assert.equal(TRANSCRIPT_WIDTH_MIN_REM, data.transcriptWidth.minRem);
		assert.equal(TRANSCRIPT_WIDTH_MAX_REM, data.transcriptWidth.maxRem);
		assert.equal(TRANSCRIPT_WIDTH_STEP_REM, data.transcriptWidth.stepRem);
		assert.equal(EXTRACTION_CHUNK_TOKENS_FLOOR, data.extractionChunkTokensFloor);
		assert.equal(COMPACTION_THRESHOLD_FLOOR, data.compactionThresholdFloor);
		assert.deepEqual(FACTORY_SETTINGS, data.factory);
		assert.equal(FACTORY_SETTINGS.version, CURRENT_SETTINGS_VERSION);
		for (const kind of DISCLOSURE_KINDS) {
			assert.equal(FACTORY_SETTINGS.appearance.expandByDefault[kind], DISCLOSURES[kind].expandByDefault);
		}
	});

	it("dictation.json matches the dictation constants", () => {
		const data = readData("dictation.json");
		assert.deepEqual(DICTATION_ENGINES, data.engines);
		assert.deepEqual([...GROQ_DICTATION_MODELS], data.groqModels);
		assert.deepEqual(DICTATION_LANGUAGES, data.languages);
		assert.deepEqual(BATCH_DICTATION_LANGUAGES, data.batchLanguages);
	});
});
