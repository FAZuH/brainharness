import { isHexColor, isTranscriptMaxWidth, DISCLOSURE_KINDS, TRANSCRIPT_WIDTH_MAX_REM, TRANSCRIPT_WIDTH_MIN_REM, type AppearanceSettings, type DisclosureKind } from "@brainharness/schema/settings";
import { COLOR_OVERRIDE_KEYS, isThemeId, type AppearanceColorOverrides, type ColorOverrideKey } from "@brainharness/schema/themes";

export type SettingsBodyResult<T> =
	| { ok: true; settings: T }
	| { ok: false; error: string };

function asRecord(body: unknown): Record<string, unknown> | null {
	if (!body || typeof body !== "object" || Array.isArray(body)) return null;
	return body as Record<string, unknown>;
}

function parseHexOrNull(value: unknown, field: string): { color?: string | null; error?: string } {
	if (value === null) return { color: null };
	if (typeof value !== "string" || !isHexColor(value)) {
		return { error: `${field} must be a #hex color or null` };
	}
	return { color: value };
}

export function parseAppearanceSettingsBody(body: unknown): SettingsBodyResult<AppearanceSettings> {
	const raw = asRecord(body);
	if (!raw) return { ok: false, error: "Invalid JSON body" };
	const settings: AppearanceSettings = {};
	if (raw.theme !== undefined) {
		if (!isThemeId(raw.theme)) return { ok: false, error: "theme must be a theme id (lowercase slug)" };
		settings.theme = raw.theme;
	}
	if (raw.background !== undefined) {
		const parsed = parseHexOrNull(raw.background, "background");
		if (parsed.error) return { ok: false, error: parsed.error };
		settings.background = parsed.color ?? null;
	}
	if (raw.colors !== undefined) {
		const colors = asRecord(raw.colors);
		if (!colors) return { ok: false, error: "colors must be an object" };
		const out: AppearanceColorOverrides = {};
		for (const [key, value] of Object.entries(colors)) {
			if (!(COLOR_OVERRIDE_KEYS as readonly string[]).includes(key)) {
				return { ok: false, error: `unknown color "${key}" (supported: ${COLOR_OVERRIDE_KEYS.join(", ")})` };
			}
			const parsed = parseHexOrNull(value, `colors.${key}`);
			if (parsed.error) return { ok: false, error: parsed.error };
			out[key as ColorOverrideKey] = parsed.color ?? null;
		}
		settings.colors = out;
	}
	if (raw.fontFamily !== undefined) {
		if (raw.fontFamily !== null && (typeof raw.fontFamily !== "string" || !raw.fontFamily.trim())) {
			return { ok: false, error: "fontFamily must be a non-empty string or null" };
		}
		settings.fontFamily = raw.fontFamily as string | null;
	}
	if (raw.proseFontSize !== undefined) {
		if (
			typeof raw.proseFontSize !== "number" ||
			!Number.isInteger(raw.proseFontSize) ||
			raw.proseFontSize < 12 ||
			raw.proseFontSize > 24
		) {
			return { ok: false, error: "proseFontSize must be an integer between 12 and 24" };
		}
		settings.proseFontSize = raw.proseFontSize;
	}
	if (raw.codeLigatures !== undefined) {
		if (typeof raw.codeLigatures !== "boolean") {
			return { ok: false, error: "codeLigatures must be a boolean" };
		}
		settings.codeLigatures = raw.codeLigatures;
	}
	if (raw.sessionNameSerif !== undefined) {
		if (typeof raw.sessionNameSerif !== "boolean") {
			return { ok: false, error: "sessionNameSerif must be a boolean" };
		}
		settings.sessionNameSerif = raw.sessionNameSerif;
	}
	if (raw.compactSessionList !== undefined) {
		if (typeof raw.compactSessionList !== "boolean") {
			return { ok: false, error: "compactSessionList must be a boolean" };
		}
		settings.compactSessionList = raw.compactSessionList;
	}
	if (raw.transcriptMaxWidth !== undefined) {
		if (!isTranscriptMaxWidth(raw.transcriptMaxWidth)) {
			return {
				ok: false,
				error: `transcriptMaxWidth must be an even integer between ${TRANSCRIPT_WIDTH_MIN_REM} and ${TRANSCRIPT_WIDTH_MAX_REM} (rem); omit it for Full`,
			};
		}
		settings.transcriptMaxWidth = raw.transcriptMaxWidth;
	}
	if (raw.adaptiveQuestions !== undefined) {
		if (typeof raw.adaptiveQuestions !== "boolean") {
			return { ok: false, error: "adaptiveQuestions must be a boolean" };
		}
		settings.adaptiveQuestions = raw.adaptiveQuestions;
	}
	if (raw.mdRendering !== undefined) {
		const md = asRecord(raw.mdRendering);
		if (!md) return { ok: false, error: "mdRendering must be an object" };
		const rendering: NonNullable<AppearanceSettings["mdRendering"]> = {};
		if (md.headingWeight !== undefined) {
			if (
				typeof md.headingWeight !== "number" ||
				!Number.isInteger(md.headingWeight) ||
				md.headingWeight < 100 ||
				md.headingWeight > 900
			) {
				return { ok: false, error: "mdRendering.headingWeight must be an integer between 100 and 900" };
			}
			rendering.headingWeight = md.headingWeight;
		}
		if (md.boldColor !== undefined) {
			const parsed = parseHexOrNull(md.boldColor, "mdRendering.boldColor");
			if (parsed.error) return { ok: false, error: parsed.error };
			rendering.boldColor = parsed.color ?? null;
		}
		if (md.italicColor !== undefined) {
			const parsed = parseHexOrNull(md.italicColor, "mdRendering.italicColor");
			if (parsed.error) return { ok: false, error: parsed.error };
			rendering.italicColor = parsed.color ?? null;
		}
		if (Object.keys(rendering).length) settings.mdRendering = rendering;
	}
	if (raw.expandByDefault !== undefined) {
		const stored = asRecord(raw.expandByDefault);
		if (!stored) return { ok: false, error: "expandByDefault must be an object" };
		const expandByDefault: NonNullable<AppearanceSettings["expandByDefault"]> = {};
		for (const [kind, open] of Object.entries(stored)) {
			if (!(DISCLOSURE_KINDS as readonly string[]).includes(kind)) {
				return { ok: false, error: `unknown expandByDefault kind "${kind}" (supported: ${DISCLOSURE_KINDS.join(", ")})` };
			}
			if (typeof open !== "boolean") return { ok: false, error: `expandByDefault.${kind} must be a boolean` };
			expandByDefault[kind as DisclosureKind] = open;
		}
		settings.expandByDefault = expandByDefault;
	}
	return { ok: true, settings };
}
