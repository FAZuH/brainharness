/**
 * Shared boot seed builder backing BOTH `GET /api/boot` and per-request
 * `index.html` SSR-equivalent injection (theme class, CSS vars, and
 * `window.__LH_BOOT__` so the first frame never flashes the wrong theme).
 */
import type { BootSeed } from "@brainharness/schema/effect-schemas";
import { resolveSettings } from "@brainharness/schema/settings-resolution";
import { slotsConfigured } from "@brainharness/schema/settings";
import { readSettings } from "@brainharness/core/store/settings";
import { readThemeBoot } from "./theme-boot.ts";
import { firstComposerModel } from "./model-catalog.ts";

export function buildBootSeed(): BootSeed {
	const { appearance, theme, vars } = readThemeBoot();
	const record = readSettings();
	const rendering = resolveSettings(record ?? null).graph.rendering;
	return {
		appearance,
		theme,
		vars,
		configured: slotsConfigured(record?.models),
		graphRendering: rendering,
		modelDisplay: firstComposerModel(record?.models) as BootSeed["modelDisplay"],
	};
}

/** Escape JSON for safe inline `<script>` embedding (`</script>` / U+2028 / U+2029). */
export function serializeBootScriptJson(value: unknown): string {
	return JSON.stringify(value)
		.replaceAll("<", "\\u003c")
		.replaceAll(">", "\\u003e")
		.replaceAll("&", "\\u0026")
		.replaceAll("\u2028", "\\u2028")
		.replaceAll("\u2029", "\\u2029");
}

function escapeAttr(value: string): string {
	return value
		.replaceAll("&", "&amp;")
		.replaceAll('"', "&quot;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;");
}

/** Inject `class`, inline theme CSS `style`, and `window.__LH_BOOT__` into `index.html`. */
export function injectBootIntoHtml(html: string, seed: BootSeed): string {
	const inlineStyle = Object.entries(seed.vars)
		.map(([k, v]) => `${k}:${v}`)
		.join(";");
	const headTag = `<script>window.__LH_BOOT__=${serializeBootScriptJson(seed)};</script>`;

	let out = html.replace(
		/<html(\s[^>]*)?>/i,
		`<html lang="en" class="${escapeAttr(seed.theme.mode)}" style="${escapeAttr(inlineStyle)}">`,
	);
	if (out.includes("<!--LH_BOOT_HEAD-->")) {
		out = out.replace("<!--LH_BOOT_HEAD-->", headTag);
	} else {
		out = out.replace(/<\/head>/i, `${headTag}</head>`);
	}
	return out;
}
