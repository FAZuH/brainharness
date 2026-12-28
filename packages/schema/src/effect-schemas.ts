/**
 * Structural, pass-through-safe Effect 4.x Schemas mirroring BrainHarness wire
 * contracts. Handlers keep their existing validation, status codes, and error
 * messages; `Schema.Unknown` / `Schema.declare` avoid stripping excess fields
 * or rejecting third-party Pi `LhMessage` shapes.
 */
import { Schema } from "effect";
import type { LhMessage } from "./native-message-types.ts";
import type { ChatDeleteMode, GraphSnapshot } from "./contracts/graph.ts";
import type { ChatListItem, ChatRecord, ChatSettings } from "./contracts/chat.ts";
import type { DispatchJobStatus, JobRecord } from "./contracts/jobs.ts";
import type { ModelCatalogRefreshResponse, ModelCatalogResponse } from "./contracts/models.ts";
import type { PluginInfo } from "./plugins.ts";
import type { Theme, ThemeFile } from "./themes.ts";
import type { UserSettings } from "./settings.ts";
import type { ServerEvent } from "./events.ts";

/** Generic JSON pass-through preserving all keys verbatim. */
export const JsonObjectSchema = Schema.Record(Schema.String, Schema.Unknown);

/** Standard LearnHarness error JSON envelope (`{ error: string, code?: string, ... }`). */
export const ApiErrorBodySchema = Schema.Struct({
	error: Schema.String,
});

/** Opaque typed declaration for deep Pi agent messages (`LhMessage`). */
export const LhMessageSchema = Schema.declare<LhMessage>(
	(u): u is LhMessage => typeof u === "object" && u !== null && typeof (u as { id?: unknown }).id === "string",
	{ identifier: "LhMessage" },
);

export const ChatDeleteModeSchema = Schema.Literals(["preserve", "purge"]);
export const _chatDeleteModeCheck: (v: Schema.Schema.Type<typeof ChatDeleteModeSchema>) => ChatDeleteMode = (v) => v;

export const ChatSettingsSchema = Schema.declare<ChatSettings>(
	(u): u is ChatSettings => typeof u === "object" && u !== null,
	{ identifier: "ChatSettings" },
);

export const ChatListItemSchema = Schema.declare<ChatListItem>(
	(u): u is ChatListItem => typeof u === "object" && u !== null && typeof (u as { id?: unknown }).id === "string",
	{ identifier: "ChatListItem" },
);

export const ChatRecordSchema = Schema.declare<ChatRecord>(
	(u): u is ChatRecord => typeof u === "object" && u !== null && typeof (u as { id?: unknown }).id === "string",
	{ identifier: "ChatRecord" },
);

export const DispatchJobStatusSchema = Schema.declare<DispatchJobStatus>(
	(u): u is DispatchJobStatus => typeof u === "object" && u !== null && typeof (u as { id?: unknown }).id === "string",
	{ identifier: "DispatchJobStatus" },
);

export const JobRecordSchema = Schema.declare<JobRecord>(
	(u): u is JobRecord => typeof u === "object" && u !== null && typeof (u as { id?: unknown }).id === "string",
	{ identifier: "JobRecord" },
);

export const GraphSnapshotSchema = Schema.declare<GraphSnapshot>(
	(u): u is GraphSnapshot => typeof u === "object" && u !== null,
	{ identifier: "GraphSnapshot" },
);

export const ModelCatalogResponseSchema = Schema.declare<ModelCatalogResponse>(
	(u): u is ModelCatalogResponse => typeof u === "object" && u !== null,
	{ identifier: "ModelCatalogResponse" },
);

export const ModelCatalogRefreshResponseSchema = Schema.declare<ModelCatalogRefreshResponse>(
	(u): u is ModelCatalogRefreshResponse => typeof u === "object" && u !== null,
	{ identifier: "ModelCatalogRefreshResponse" },
);

export const PluginInfoSchema = Schema.declare<PluginInfo>(
	(u): u is PluginInfo => typeof u === "object" && u !== null && typeof (u as { id?: unknown }).id === "string",
	{ identifier: "PluginInfo" },
);

export const ThemeSchema = Schema.declare<Theme>(
	(u): u is Theme => typeof u === "object" && u !== null && typeof (u as { id?: unknown }).id === "string",
	{ identifier: "Theme" },
);

export const ThemeFileSchema = Schema.declare<ThemeFile>(
	(u): u is ThemeFile => typeof u === "object" && u !== null,
	{ identifier: "ThemeFile" },
);

export const UserSettingsSchema = Schema.declare<UserSettings>(
	(u): u is UserSettings => typeof u === "object" && u !== null,
	{ identifier: "UserSettings" },
);

export const ServerEventSchema = Schema.declare<ServerEvent>(
	(u): u is ServerEvent => typeof u === "object" && u !== null && typeof (u as { type?: unknown }).type === "string",
	{ identifier: "ServerEvent" },
);

/** Seed payload returned by `GET /api/boot` and injected as `window.__LH_BOOT__`. */
export interface BootSeed {
	appearance: UserSettings["appearance"];
	theme: Theme;
	vars: Record<string, string>;
	configured: boolean;
	graphRendering: boolean;
	modelDisplay: {
		model: { provider: string; id: string; name: string };
		thinkingLevel: string;
		levels: string[];
	} | null;
}

export const BootSeedSchema = Schema.declare<BootSeed>(
	(u): u is BootSeed => typeof u === "object" && u !== null && typeof (u as { configured?: unknown }).configured === "boolean",
	{ identifier: "BootSeed" },
);

/** Session-kind status summary returned on `GET /api/chats/:id` (includes `icon` for SPA parity). */
export interface ChatSessionKindStatus {
	id: string;
	available: boolean;
	shape?: "teaching" | "practice" | "free";
	label?: string;
	icon?: string;
	pluginId?: string;
	pluginName?: string;
	reason?: string;
}

/** Extended response returned by `GET /api/chats/:id` (includes SPA seed fields; `sessionKindBinding` stays stripped). */
export interface ChatDetailResponse extends Omit<ChatRecord, "imageSnapshots"> {
	pluginQuestionAvailability?: unknown;
	pluginProblemAvailability?: unknown;
	pricing?: unknown;
	turnInFlight: boolean;
	turnError?: string | null;
	compacting: boolean;
	coverage?: unknown;
	sessionKind?: ChatSessionKindStatus;
	/** SPA seed parity with old `app/chat/[id]/page.tsx`. */
	hasRecord: boolean;
	pluginRecordBoundPractice: boolean;
	jobs: DispatchJobStatus[];
	modelDisplay: BootSeed["modelDisplay"];
}
