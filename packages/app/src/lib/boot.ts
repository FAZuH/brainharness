import type { BootSeed } from "@brainharness/schema/effect-schemas";
import { BUILTIN_THEMES, effectiveColors, resolveTheme, themeVars } from "@brainharness/schema/themes";

declare global {
	interface Window {
		__LH_BOOT__?: BootSeed;
	}
}

export function fallbackBootSeed(): BootSeed {
	const theme = resolveTheme(undefined, BUILTIN_THEMES);
	return {
		appearance: undefined,
		theme,
		vars: themeVars(effectiveColors(theme, undefined), theme.mode),
		configured: false,
		graphRendering: true,
		modelDisplay: null,
	};
}

export function readInjectedBootSeed(): BootSeed | null {
	if (typeof window === "undefined") return null;
	return window.__LH_BOOT__ ?? null;
}

export async function fetchBootSeed(): Promise<BootSeed> {
	const res = await fetch("/api/boot", { cache: "no-store" });
	if (!res.ok) throw new Error(`Failed to load boot seed (${res.status})`);
	return (await res.json()) as BootSeed;
}

export function applyThemeVarsToDocument(seed: BootSeed): void {
	if (typeof document === "undefined") return;
	const html = document.documentElement;
	html.classList.remove("light", "dark");
	html.classList.add(seed.theme.mode);
	for (const [k, v] of Object.entries(seed.vars)) {
		html.style.setProperty(k, v);
	}
}
