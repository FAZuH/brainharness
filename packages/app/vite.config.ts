import path from "node:path";
import { createRequire } from "node:module";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const require = createRequire(import.meta.url);
const rootPkg = require("../../package.json") as { version: string; homepage: string };
const API_TARGET = process.env.LH_API_URL ?? "http://127.0.0.1:3001";

/** Vite dev serves CJS files outside root raw without named ESM exports;
 *  wrap the 3 pure desktop codec `.cjs` modules during `vite serve`. */
function desktopCodecCjsPlugin() {
	return {
		name: "desktop-codec-cjs",
		apply: "serve" as const,
		transform(code: string, id: string) {
			const cleanId = id.split("?")[0]!;
			if (!cleanId.endsWith("-codec.cjs") || !cleanId.includes("/packages/desktop/")) return null;
			const mod = require(cleanId) as Record<string, unknown>;
			const names = Object.keys(mod);
			const wrapped = [
				"const __cjsExports = (() => {",
				"const module = { exports: {} };",
				"const exports = module.exports;",
				code,
				"return module.exports;",
				"})();",
				...names.map((n) => `export const ${n} = __cjsExports[${JSON.stringify(n)}];`),
				"export default __cjsExports;",
			].join("\n");
			return { code: wrapped, map: null };
		},
	};
}

export default defineConfig({
	plugins: [desktopCodecCjsPlugin(), react(), tailwindcss()],
	resolve: {
		alias: {
			"@": path.resolve(import.meta.dirname, "src"),
		},
	},
	define: {
		"process.env.LH_VERSION": JSON.stringify(rootPkg.version),
		"process.env.LH_HOMEPAGE": JSON.stringify(rootPkg.homepage),
	},
	server: {
		host: "localhost",
		port: Number(process.env.LH_WEB_PORT ?? 3000),
		proxy: {
			"/api": {
				target: API_TARGET,
				changeOrigin: false,
				// Preserve streaming SSE/NDJSON responses without buffering.
				configure(proxy) {
					proxy.on("proxyRes", (proxyRes) => {
						const ct = proxyRes.headers["content-type"] ?? "";
						if (ct.includes("text/event-stream") || ct.includes("application/x-ndjson")) {
							proxyRes.headers["cache-control"] = "no-cache, no-transform";
							proxyRes.headers["x-accel-buffering"] = "no";
						}
					});
				},
			},
			"/openapi.json": {
				target: API_TARGET,
				changeOrigin: false,
			},
			"/plugin-authoring": {
				target: API_TARGET,
				changeOrigin: false,
			},
		},
	},
	build: {
		outDir: "dist",
		emptyOutDir: true,
	},
});
