export {
	ClientError,
	type ClientErrorReason,
	make as createClient,
	type ClientOptions,
	type RequestOptions,
} from "./generated/index.js";
export * from "./generated/index.js";
export { readSse, readNdjson, type SseMessage } from "./sse.js";

function normalizeBase(baseUrl: string): string {
	return baseUrl.endsWith("/") ? baseUrl.slice(0, -1) : baseUrl;
}

function encodeSegments(path: string): string {
	return path
		.split("/")
		.filter((segment) => segment.length > 0)
		.map((segment) => encodeURIComponent(segment))
		.join("/");
}

export function chatMarkdownUrl(baseUrl: string, chatId: string): string {
	return `${normalizeBase(baseUrl)}/api/chats/${encodeURIComponent(chatId)}/markdown`;
}

export function pluginAssetUrl(baseUrl: string, pluginId: string, assetPath: string): string {
	return `${normalizeBase(baseUrl)}/api/plugins/${encodeURIComponent(pluginId)}/assets/${encodeSegments(assetPath)}`;
}

export function pluginCatalogImageUrl(baseUrl: string, pluginId: string): string {
	return `${normalizeBase(baseUrl)}/api/plugin-catalog/${encodeURIComponent(pluginId)}/image`;
}
