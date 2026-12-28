/**
 * Shared `@brainharness/client` instance for `@brainharness/app` (same-origin
 * by default). Tests or embedders can override `baseUrl`/`fetch` cleanly via
 * `setApiClient`.
 */
import {
	chatMarkdownUrl,
	createClient,
	pluginAssetUrl,
	pluginCatalogImageUrl,
} from "@brainharness/client";

export type BrainHarnessClient = ReturnType<typeof createClient>;

let currentBaseUrl = "";
let currentFetch: typeof globalThis.fetch = (...args) => globalThis.fetch(...args);
let currentClient: BrainHarnessClient = createClient({ baseUrl: currentBaseUrl });

export function getApiClient(): BrainHarnessClient {
	return currentClient;
}

export function setApiClient(options: {
	baseUrl?: string;
	fetch?: typeof globalThis.fetch;
	headers?: Record<string, string>;
}): BrainHarnessClient {
	currentBaseUrl = (options.baseUrl ?? "").replace(/\/$/, "");
	currentFetch = options.fetch ?? ((...args) => globalThis.fetch(...args));
	currentClient = createClient({
		baseUrl: currentBaseUrl,
		fetch: currentFetch,
		headers: options.headers,
	});
	return currentClient;
}

export function apiBaseUrl(): string {
	return currentBaseUrl;
}

export function apiUrl(path: string): string {
	if (!path.startsWith("/")) return path;
	return `${currentBaseUrl}${path}`;
}

export function apiFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
	if (typeof input === "string" && input.startsWith("/api")) {
		return currentFetch(apiUrl(input), init);
	}
	return currentFetch(input, init);
}

export { chatMarkdownUrl, pluginAssetUrl, pluginCatalogImageUrl };
