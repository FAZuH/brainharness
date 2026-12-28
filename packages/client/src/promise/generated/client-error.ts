export type ClientErrorReason =
	"Transport" | "HttpError" | "UnexpectedStatus" | "UnsupportedContentType" | "MalformedResponse" | "SseEventTooLarge";

export class ClientError extends Error {
	override readonly name = "ClientError";
	readonly status?: number;
	readonly code?: string;
	readonly body?: unknown;
	constructor(
		readonly reason: ClientErrorReason,
		options?: ErrorOptions & {
			readonly status?: number;
			readonly code?: string;
			readonly body?: unknown;
			readonly detail?: string | null;
		},
	) {
		const detail = options?.detail ?? (options?.cause instanceof Error ? options.cause.message : undefined);
		const suffix = detail ? `: ${detail}` : options?.status !== undefined ? ` (${options.status})` : "";
		super(`${reason}${suffix}`, options);
		this.status = options?.status;
		this.code = options?.code;
		this.body = options?.body;
	}
}
