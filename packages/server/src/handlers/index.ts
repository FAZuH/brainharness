/**
 * All 12 Effect 4.2.2 `HttpApiBuilder.group` implementations covering every
 * endpoint in `@brainharness/protocol` (83 operations across 57 paths).
 */
import { Effect } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";
import { Api } from "../api.ts";
import { buildBootSeed } from "../runtime/boot.ts";
import { extractWildcardSegments, invokeWebHandler, type WebRouteHandler } from "./bridge.ts";

import * as activityRoute from "./routes/activity/route.ts";
import * as activityAbortRoute from "./routes/activity/abort/route.ts";
import * as antigravityRoute from "./routes/antigravity/route.ts";
import * as chatRoute from "./routes/chat/route.ts";
import * as chatsRoute from "./routes/chats/route.ts";
import * as chatByIdRoute from "./routes/chats/[id]/route.ts";
import * as chatArtifactUiRoute from "./routes/chats/[id]/artifact-ui/route.ts";
import * as chatDismissRoute from "./routes/chats/[id]/dismiss/route.ts";
import * as chatImageRoute from "./routes/chats/[id]/images/[snapshotId]/route.ts";
import * as chatMarkdownRoute from "./routes/chats/[id]/markdown/route.ts";
import * as chatSettingsRoute from "./routes/chats/[id]/settings/route.ts";
import * as chatSideChatsRoute from "./routes/chats/[id]/side-chats/route.ts";
import * as chatSideChatByIdRoute from "./routes/chats/[id]/side-chats/[threadId]/route.ts";
import * as chatSideChatStopRoute from "./routes/chats/[id]/side-chats/[threadId]/stop/route.ts";
import * as chatSteerRoute from "./routes/chats/[id]/steer/route.ts";
import * as chatStreamRoute from "./routes/chats/[id]/stream/route.ts";
import * as claudeCodeRoute from "./routes/claude-code/route.ts";
import * as customProviderRoute from "./routes/custom-provider/route.ts";
import * as eventsRoute from "./routes/events/route.ts";
import * as graphRoute from "./routes/graph/route.ts";
import * as graphCostsRoute from "./routes/graph/costs/route.ts";
import * as graphExtractRoute from "./routes/graph/coverage/extract/route.ts";
import * as graphImportRoute from "./routes/graph/import/route.ts";
import * as graphNodeByIdRoute from "./routes/graph/nodes/[id]/route.ts";
import * as graphPositionsRoute from "./routes/graph/positions/route.ts";
import * as graphRenderSettingsRoute from "./routes/graph/render-settings/route.ts";
import * as graphSourcesRoute from "./routes/graph/sources/route.ts";
import * as graphFolderByIdRoute from "./routes/graph/sources/folders/[id]/route.ts";
import * as graphStatusRoute from "./routes/graph/status/route.ts";
import * as jobsRoute from "./routes/jobs/route.ts";
import * as keysRoute from "./routes/keys/route.ts";
import * as keyByIdRoute from "./routes/keys/[id]/route.ts";
import * as modelsRoute from "./routes/models/route.ts";
import * as pluginCatalogRoute from "./routes/plugin-catalog/route.ts";
import * as pluginCatalogByIdRoute from "./routes/plugin-catalog/[id]/route.ts";
import * as pluginCatalogImageRoute from "./routes/plugin-catalog/[id]/image/route.ts";
import * as pluginCatalogUpdateRoute from "./routes/plugin-catalog/[id]/update/route.ts";
import * as pluginsRoute from "./routes/plugins/route.ts";
import * as pluginByIdRoute from "./routes/plugins/[id]/route.ts";
import * as pluginAssetsRoute from "./routes/plugins/[id]/assets/[...file]/route.ts";
import * as pluginCallRoute from "./routes/plugins/[id]/call/route.ts";
import * as pluginDocumentsMarkdownRoute from "./routes/plugins/[id]/documents/markdown/route.ts";
import * as searchRoute from "./routes/search/route.ts";
import * as settingsRoute from "./routes/settings/route.ts";
import * as settingsSectionRoute from "./routes/settings/[section]/route.ts";
import * as settingsPromptsRoute from "./routes/settings/prompts/route.ts";
import * as settingsPromptSegmentRoute from "./routes/settings/prompts/[...segment]/route.ts";
import * as sttCustomKeyRoute from "./routes/stt/custom-key/route.ts";
import * as sttLocalRoute from "./routes/stt/local/route.ts";
import * as sttLocalModelRoute from "./routes/stt/local/model/route.ts";
import * as sttTokenRoute from "./routes/stt/token/route.ts";
import * as sttTranscribeRoute from "./routes/stt/transcribe/[engine]/route.ts";
import * as subscriptionsRoute from "./routes/subscriptions/route.ts";
import * as subscriptionsBrowserRoute from "./routes/subscriptions/browser/route.ts";
import * as themesRoute from "./routes/themes/route.ts";
import * as themeByIdRoute from "./routes/themes/[id]/route.ts";

// Re-export the document route module for OPTIONS / 405 handling in `routes.ts`.
export { pluginDocumentsMarkdownRoute };

export const BootHandlers = HttpApiBuilder.group(Api, "boot", (handlers) =>
	handlers.handleRaw("get", () =>
		Effect.sync(() =>
			HttpServerResponse.fromWeb(
				Response.json(buildBootSeed(), { headers: { "Cache-Control": "no-store" } }),
			),
		),
	),
);

export const EventsHandlers = HttpApiBuilder.group(Api, "events", (handlers) =>
	handlers.handleRaw("stream", () => invokeWebHandler(eventsRoute.GET as WebRouteHandler)),
);

export const ActivityHandlers = HttpApiBuilder.group(Api, "activity", (handlers) =>
	handlers
		.handleRaw("get", () => invokeWebHandler(activityRoute.GET as WebRouteHandler))
		.handleRaw("abort", () => invokeWebHandler(activityAbortRoute.POST as WebRouteHandler)),
);

export const JobsHandlers = HttpApiBuilder.group(Api, "jobs", (handlers) =>
	handlers.handleRaw("list", () => invokeWebHandler(jobsRoute.GET as WebRouteHandler)),
);

export const ChatsHandlers = HttpApiBuilder.group(Api, "chats", (handlers) =>
	handlers
		.handleRaw("send", () => invokeWebHandler(chatRoute.POST as WebRouteHandler))
		.handleRaw("list", () => invokeWebHandler(chatsRoute.GET as WebRouteHandler))
		.handleRaw("create", () => invokeWebHandler(chatsRoute.POST as WebRouteHandler))
		.handleRaw("get", ({ params }) => invokeWebHandler(chatByIdRoute.GET as WebRouteHandler, params))
		.handleRaw("rename", ({ params }) => invokeWebHandler(chatByIdRoute.PUT as WebRouteHandler, params))
		.handleRaw("delete", ({ params }) => invokeWebHandler(chatByIdRoute.DELETE as WebRouteHandler, params))
		.handleRaw("artifactUi", ({ params }) => invokeWebHandler(chatArtifactUiRoute.POST as WebRouteHandler, params))
		.handleRaw("dismiss", ({ params }) => invokeWebHandler(chatDismissRoute.POST as WebRouteHandler, params))
		.handleRaw("image", ({ params }) => invokeWebHandler(chatImageRoute.GET as WebRouteHandler, params))
		.handleRaw("markdown", ({ params }) => invokeWebHandler(chatMarkdownRoute.GET as WebRouteHandler, params))
		.handleRaw("updateSettings", ({ params }) => invokeWebHandler(chatSettingsRoute.PUT as WebRouteHandler, params))
		.handleRaw("listSideChats", ({ params }) => invokeWebHandler(chatSideChatsRoute.GET as WebRouteHandler, params))
		.handleRaw("askSideChat", ({ params }) => invokeWebHandler(chatSideChatsRoute.POST as WebRouteHandler, params))
		.handleRaw("watchSideChat", ({ params }) => invokeWebHandler(chatSideChatByIdRoute.GET as WebRouteHandler, params))
		.handleRaw("setSideChatOpen", ({ params }) => invokeWebHandler(chatSideChatByIdRoute.PATCH as WebRouteHandler, params))
		.handleRaw("stopSideChat", ({ params }) => invokeWebHandler(chatSideChatStopRoute.POST as WebRouteHandler, params))
		.handleRaw("steer", ({ params }) => invokeWebHandler(chatSteerRoute.POST as WebRouteHandler, params))
		.handleRaw("stream", ({ params }) => invokeWebHandler(chatStreamRoute.GET as WebRouteHandler, params)),
);

export const GraphHandlers = HttpApiBuilder.group(Api, "graph", (handlers) =>
	handlers
		.handleRaw("get", () => invokeWebHandler(graphRoute.GET as WebRouteHandler))
		.handleRaw("costs", () => invokeWebHandler(graphCostsRoute.GET as WebRouteHandler))
		.handleRaw("extractCoverage", () => invokeWebHandler(graphExtractRoute.POST as WebRouteHandler))
		.handleRaw("import", () => invokeWebHandler(graphImportRoute.POST as WebRouteHandler))
		.handleRaw("deleteNode", ({ params }) => invokeWebHandler(graphNodeByIdRoute.DELETE as WebRouteHandler, params))
		.handleRaw("savePositions", () => invokeWebHandler(graphPositionsRoute.PUT as WebRouteHandler))
		.handleRaw("getRenderSettings", () => invokeWebHandler(graphRenderSettingsRoute.GET as WebRouteHandler))
		.handleRaw("updateRenderSettings", () => invokeWebHandler(graphRenderSettingsRoute.PUT as WebRouteHandler))
		.handleRaw("listSources", () => invokeWebHandler(graphSourcesRoute.GET as WebRouteHandler))
		.handleRaw("updateSources", () => invokeWebHandler(graphSourcesRoute.POST as WebRouteHandler))
		.handleRaw("deleteSources", () => invokeWebHandler(graphSourcesRoute.DELETE as WebRouteHandler))
		.handleRaw("deleteFolder", ({ params }) => invokeWebHandler(graphFolderByIdRoute.DELETE as WebRouteHandler, params))
		.handleRaw("status", () => invokeWebHandler(graphStatusRoute.GET as WebRouteHandler)),
);

export const ModelsHandlers = HttpApiBuilder.group(Api, "models", (handlers) =>
	handlers
		.handleRaw("list", () => invokeWebHandler(modelsRoute.GET as WebRouteHandler))
		.handleRaw("refresh", () => invokeWebHandler(modelsRoute.POST as WebRouteHandler))
		.handleRaw("searchStatus", () => invokeWebHandler(searchRoute.GET as WebRouteHandler)),
);

export const ProvidersHandlers = HttpApiBuilder.group(Api, "providers", (handlers) =>
	handlers
		.handleRaw("listKeys", () => invokeWebHandler(keysRoute.GET as WebRouteHandler))
		.handleRaw("setKey", ({ params }) => invokeWebHandler(keyByIdRoute.PUT as WebRouteHandler, params))
		.handleRaw("deleteKey", ({ params }) => invokeWebHandler(keyByIdRoute.DELETE as WebRouteHandler, params))
		.handleRaw("getCustomProvider", () => invokeWebHandler(customProviderRoute.GET as WebRouteHandler))
		.handleRaw("createCustomProvider", () => invokeWebHandler(customProviderRoute.POST as WebRouteHandler))
		.handleRaw("updateCustomProvider", () => invokeWebHandler(customProviderRoute.PATCH as WebRouteHandler))
		.handleRaw("deleteCustomProvider", () => invokeWebHandler(customProviderRoute.DELETE as WebRouteHandler))
		.handleRaw("antigravity", () => invokeWebHandler(antigravityRoute.GET as WebRouteHandler))
		.handleRaw("claudeCode", () => invokeWebHandler(claudeCodeRoute.GET as WebRouteHandler))
		.handleRaw("getSubscriptions", () => invokeWebHandler(subscriptionsRoute.GET as WebRouteHandler))
		.handleRaw("updateSubscriptions", () => invokeWebHandler(subscriptionsRoute.POST as WebRouteHandler))
		.handleRaw("getSubscriptionsBrowser", () => invokeWebHandler(subscriptionsBrowserRoute.GET as WebRouteHandler))
		.handleRaw("updateSubscriptionsBrowser", () => invokeWebHandler(subscriptionsBrowserRoute.POST as WebRouteHandler)),
);

export const PluginsHandlers = HttpApiBuilder.group(Api, "plugins", (handlers) =>
	handlers
		.handleRaw("list", () => invokeWebHandler(pluginsRoute.GET as WebRouteHandler))
		.handleRaw("create", () => invokeWebHandler(pluginsRoute.POST as WebRouteHandler))
		.handleRaw("update", () => invokeWebHandler(pluginsRoute.PUT as WebRouteHandler))
		.handleRaw("updateOne", ({ params }) => invokeWebHandler(pluginByIdRoute.PUT as WebRouteHandler, params))
		.handleRaw("asset", ({ params }) =>
			Effect.gen(function* () {
				const req = yield* HttpServerRequest.HttpServerRequest;
				const file = extractWildcardSegments(req.originalUrl ?? req.url, /^\/api\/plugins\/[^/]+\/assets\/(.*)$/);
				return yield* invokeWebHandler(pluginAssetsRoute.GET as WebRouteHandler, { ...params, file });
			}),
		)
		.handleRaw("call", ({ params }) => invokeWebHandler(pluginCallRoute.POST as WebRouteHandler, params))
		.handleRaw("markdownDocument", ({ params }) => invokeWebHandler(pluginDocumentsMarkdownRoute.POST as WebRouteHandler, params))
		.handleRaw("listCatalog", () => invokeWebHandler(pluginCatalogRoute.GET as WebRouteHandler))
		.handleRaw("getCatalog", ({ params }) => invokeWebHandler(pluginCatalogByIdRoute.GET as WebRouteHandler, params))
		.handleRaw("installCatalog", ({ params }) => invokeWebHandler(pluginCatalogByIdRoute.POST as WebRouteHandler, params))
		.handleRaw("removeCatalog", ({ params }) => invokeWebHandler(pluginCatalogByIdRoute.DELETE as WebRouteHandler, params))
		.handleRaw("catalogImage", ({ params }) => invokeWebHandler(pluginCatalogImageRoute.GET as WebRouteHandler, params))
		.handleRaw("getCatalogUpdate", ({ params }) => invokeWebHandler(pluginCatalogUpdateRoute.GET as WebRouteHandler, params))
		.handleRaw("setCatalogUpdate", ({ params }) => invokeWebHandler(pluginCatalogUpdateRoute.PUT as WebRouteHandler, params))
		.handleRaw("applyCatalogUpdate", ({ params }) => invokeWebHandler(pluginCatalogUpdateRoute.POST as WebRouteHandler, params)),
);

export const SettingsHandlers = HttpApiBuilder.group(Api, "settings", (handlers) =>
	handlers
		.handleRaw("get", () => invokeWebHandler(settingsRoute.GET as WebRouteHandler))
		.handleRaw("updateSection", ({ params }) => invokeWebHandler(settingsSectionRoute.PUT as WebRouteHandler, params))
		.handleRaw("getPrompts", () => invokeWebHandler(settingsPromptsRoute.GET as WebRouteHandler))
		.handleRaw("updatePrompt", () =>
			Effect.gen(function* () {
				const req = yield* HttpServerRequest.HttpServerRequest;
				const segment = extractWildcardSegments(req.originalUrl ?? req.url, /^\/api\/settings\/prompts\/(.*)$/);
				return yield* invokeWebHandler(settingsPromptSegmentRoute.PUT as WebRouteHandler, { segment });
			}),
		)
		.handleRaw("deletePrompt", () =>
			Effect.gen(function* () {
				const req = yield* HttpServerRequest.HttpServerRequest;
				const segment = extractWildcardSegments(req.originalUrl ?? req.url, /^\/api\/settings\/prompts\/(.*)$/);
				return yield* invokeWebHandler(settingsPromptSegmentRoute.DELETE as WebRouteHandler, { segment });
			}),
		),
);

export const SttHandlers = HttpApiBuilder.group(Api, "stt", (handlers) =>
	handlers
		.handleRaw("getCustomKey", () => invokeWebHandler(sttCustomKeyRoute.GET as WebRouteHandler))
		.handleRaw("setCustomKey", () => invokeWebHandler(sttCustomKeyRoute.PUT as WebRouteHandler))
		.handleRaw("deleteCustomKey", () => invokeWebHandler(sttCustomKeyRoute.DELETE as WebRouteHandler))
		.handleRaw("getLocal", () => invokeWebHandler(sttLocalRoute.GET as WebRouteHandler))
		.handleRaw("downloadLocalModel", () => invokeWebHandler(sttLocalModelRoute.POST as WebRouteHandler))
		.handleRaw("deleteLocalModel", () => invokeWebHandler(sttLocalModelRoute.DELETE as WebRouteHandler))
		.handleRaw("getToken", () => invokeWebHandler(sttTokenRoute.GET as WebRouteHandler))
		.handleRaw("transcribe", ({ params }) => invokeWebHandler(sttTranscribeRoute.POST as WebRouteHandler, params)),
);

export const ThemesHandlers = HttpApiBuilder.group(Api, "themes", (handlers) =>
	handlers
		.handleRaw("list", () => invokeWebHandler(themesRoute.GET as WebRouteHandler))
		.handleRaw("create", () => invokeWebHandler(themesRoute.POST as WebRouteHandler))
		.handleRaw("delete", ({ params }) => invokeWebHandler(themeByIdRoute.DELETE as WebRouteHandler, params)),
);
