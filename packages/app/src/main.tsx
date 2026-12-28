import * as React from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/jetbrains-mono";
import "@fontsource-variable/source-sans-3";
import "katex/dist/katex.min.css";
import "./globals.css";
import { App } from "./App";
import { applyThemeVarsToDocument, fetchBootSeed, readInjectedBootSeed } from "@/lib/boot";

const container = document.getElementById("root");
if (!container) throw new Error("Missing #root mount element");

async function boot() {
	let seed = readInjectedBootSeed();
	if (!seed) {
		try {
			seed = await fetchBootSeed();
			applyThemeVarsToDocument(seed);
		} catch {
			// Fall back to default built-in theme; shell renders and surfaces API errors normally.
		}
	}
	createRoot(container!).render(
		<React.StrictMode>
			<App initialBoot={seed} />
		</React.StrictMode>,
	);
}

void boot();
