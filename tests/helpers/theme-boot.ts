import fs from "node:fs";
import path from "node:path";
import { effectiveColors, isBuiltinThemeId, isThemeId, resolveTheme, sanitizeThemeFile, themeVars, type Theme, type ThemeFile } from "@brainharness/schema/themes";
import { sanitizeUserSettings, type AppearanceSettings, type UserSettings } from "@brainharness/schema/settings";

function dataDir(): string {
	return path.resolve(process.env.LH_DATA_DIR ?? path.join(process.cwd(), "data"));
}
function settingsFile(): string {
	return path.join(dataDir(), "settings.json");
}
function themesDir(): string {
	return path.join(dataDir(), "themes");
}

export function readSettings(): UserSettings | null {
	try {
		return sanitizeUserSettings(JSON.parse(fs.readFileSync(settingsFile(), "utf-8")));
	} catch {
		return null;
	}
}

export function writeSettingsRecord(raw: unknown): UserSettings {
	const settings = sanitizeUserSettings(raw);
	if (!settings) throw new Error("settings record must be a JSON object");
	fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
	fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, "\t"));
	return settings;
}

function readTheme(id: string): Theme | null {
	if (!isThemeId(id) || isBuiltinThemeId(id)) return null;
	try {
		const theme = sanitizeThemeFile(JSON.parse(fs.readFileSync(path.join(themesDir(), `${id}.json`), "utf-8")));
		return theme ? { ...theme, id, builtin: false } : null;
	} catch {
		return null;
	}
}

export const themeStore = {
	listThemes(): Theme[] {
		let names: string[];
		try {
			names = fs.readdirSync(themesDir());
		} catch {
			return [];
		}
		return names
			.filter((n) => n.endsWith(".json"))
			.map((n) => readTheme(n.slice(0, -".json".length)))
			.filter((t): t is Theme => t !== null)
			.sort((a, b) => a.id.localeCompare(b.id));
	},
	readTheme,
	writeTheme(id: string, theme: ThemeFile): void {
		if (!isThemeId(id) || isBuiltinThemeId(id)) throw new Error(`Invalid custom theme id "${id}"`);
		fs.mkdirSync(themesDir(), { recursive: true });
		const file: ThemeFile = { name: theme.name, mode: theme.mode, colors: theme.colors };
		fs.writeFileSync(path.join(themesDir(), `${id}.json`), `${JSON.stringify(file, null, "\t")}\n`);
	},
	deleteTheme(id: string): void {
		if (!isThemeId(id) || isBuiltinThemeId(id)) return;
		fs.rmSync(path.join(themesDir(), `${id}.json`), { force: true });
	},
};

export interface ThemeBoot {
	appearance: AppearanceSettings | undefined;
	theme: Theme;
	vars: Record<string, string>;
}

export function readThemeBoot(): ThemeBoot {
	const appearance = readSettings()?.appearance;
	const id = appearance?.theme;
	const custom = id && !isBuiltinThemeId(id) ? themeStore.readTheme(id) : null;
	const theme = resolveTheme(id, custom ? [custom] : []);
	return { appearance, theme, vars: themeVars(effectiveColors(theme, appearance), theme.mode) };
}
