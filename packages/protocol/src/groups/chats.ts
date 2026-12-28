import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";
import {
	ChatDeleteModeSchema,
	ChatListItemSchema,
	type ChatDetailResponse,
} from "@brainharness/schema/effect-schemas";
import {
	BadRequestError,
	ConflictError,
	InternalServerError,
	NotFoundError,
	PreconditionFailedError,
	ServiceUnavailableError,
} from "../errors.ts";

export const ChatDetailResponseSchema = Schema.declare<ChatDetailResponse>(
	(u): u is ChatDetailResponse => typeof u === "object" && u !== null,
	{ identifier: "ChatDetailResponse" },
);

const ChatsListResponseSchema = Schema.Array(ChatListItemSchema);

export const ChatsGroup = HttpApiGroup.make("chats").add(
	HttpApiEndpoint.post("send", "/api/chat", {
		payload: Schema.Unknown,
		success: Schema.Unknown,
		error: [
			BadRequestError,
			NotFoundError,
			ConflictError,
			PreconditionFailedError,
			ServiceUnavailableError,
			InternalServerError,
		],
	}),
	HttpApiEndpoint.get("list", "/api/chats", {
		success: ChatsListResponseSchema,
		error: [InternalServerError],
	}),
	HttpApiEndpoint.post("create", "/api/chats", {
		payload: Schema.Unknown,
		success: Schema.Unknown,
		error: [BadRequestError, NotFoundError, ConflictError, InternalServerError],
	}),
	HttpApiEndpoint.get("get", "/api/chats/:id", {
		params: { id: Schema.String },
		query: {
			view: Schema.optionalKey(Schema.String),
		},
		success: Schema.Union([ChatDetailResponseSchema, Schema.Unknown]),
		error: [NotFoundError, InternalServerError],
	}),
	HttpApiEndpoint.put("rename", "/api/chats/:id", {
		params: { id: Schema.String },
		payload: Schema.Unknown,
		success: Schema.Struct({ title: Schema.String }),
		error: [BadRequestError, NotFoundError, InternalServerError],
	}),
	HttpApiEndpoint.delete("delete", "/api/chats/:id", {
		params: { id: Schema.String },
		query: {
			mode: ChatDeleteModeSchema,
		},
		success: Schema.Unknown,
		error: [BadRequestError, NotFoundError, ConflictError, ServiceUnavailableError, InternalServerError],
	}),
	HttpApiEndpoint.post("artifactUi", "/api/chats/:id/artifact-ui", {
		params: { id: Schema.String },
		payload: Schema.Unknown,
		success: Schema.Unknown,
		error: [BadRequestError, NotFoundError, ConflictError, InternalServerError],
	}),
	HttpApiEndpoint.post("dismiss", "/api/chats/:id/dismiss", {
		params: { id: Schema.String },
		payload: Schema.Unknown,
		success: Schema.Unknown.pipe(HttpApiSchema.status(202)),
		error: [BadRequestError, NotFoundError, ConflictError, InternalServerError],
	}),
	HttpApiEndpoint.get("image", "/api/chats/:id/images/:snapshotId", {
		params: { id: Schema.String, snapshotId: Schema.String },
		success: Schema.Unknown,
		error: [NotFoundError, InternalServerError],
	}),
	HttpApiEndpoint.get("markdown", "/api/chats/:id/markdown", {
		params: { id: Schema.String },
		success: Schema.String.pipe(HttpApiSchema.asText({ contentType: "text/markdown" })),
		error: [NotFoundError, InternalServerError],
	}),
	HttpApiEndpoint.put("updateSettings", "/api/chats/:id/settings", {
		params: { id: Schema.String },
		payload: Schema.Unknown,
		success: Schema.Unknown,
		error: [BadRequestError, NotFoundError, InternalServerError],
	}),
	HttpApiEndpoint.get("listSideChats", "/api/chats/:id/side-chats", {
		params: { id: Schema.String },
		success: Schema.Unknown,
		error: [NotFoundError, InternalServerError],
	}),
	HttpApiEndpoint.post("askSideChat", "/api/chats/:id/side-chats", {
		params: { id: Schema.String },
		payload: Schema.Unknown,
		success: HttpApiSchema.StreamNdjson({ schema: Schema.Unknown }),
		error: [BadRequestError, NotFoundError, ConflictError, ServiceUnavailableError, InternalServerError],
	}),
	HttpApiEndpoint.get("watchSideChat", "/api/chats/:id/side-chats/:threadId", {
		params: { id: Schema.String, threadId: Schema.String },
		success: HttpApiSchema.StreamNdjson({ schema: Schema.Unknown }),
		error: [NotFoundError, InternalServerError],
	}),
	HttpApiEndpoint.patch("setSideChatOpen", "/api/chats/:id/side-chats/:threadId", {
		params: { id: Schema.String, threadId: Schema.String },
		payload: Schema.Unknown,
		success: Schema.Unknown,
		error: [BadRequestError, NotFoundError, InternalServerError],
	}),
	HttpApiEndpoint.post("stopSideChat", "/api/chats/:id/side-chats/:threadId/stop", {
		params: { id: Schema.String, threadId: Schema.String },
		success: Schema.Unknown,
		error: [NotFoundError, ConflictError, InternalServerError],
	}),
	HttpApiEndpoint.post("steer", "/api/chats/:id/steer", {
		params: { id: Schema.String },
		payload: Schema.Unknown,
		success: Schema.Unknown,
		error: [BadRequestError, NotFoundError, ConflictError, PreconditionFailedError, InternalServerError],
	}),
	HttpApiEndpoint.get("stream", "/api/chats/:id/stream", {
		params: { id: Schema.String },
		success: HttpApiSchema.StreamSse({
			data: Schema.Unknown,
			contentType: "text/event-stream",
		}),
		error: [NotFoundError, InternalServerError],
	}),
);
