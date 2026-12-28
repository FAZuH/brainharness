import { Schema } from "effect";

const baseErrorFields = {
	error: Schema.String,
	code: Schema.optionalKey(Schema.String),
};

export class BadRequestError extends Schema.TaggedError<BadRequestError>()(
	"BadRequestError",
	baseErrorFields,
	{ httpApiStatus: 400 },
) {
	override get message() {
		return this.error;
	}
}

export class ForbiddenError extends Schema.TaggedError<ForbiddenError>()(
	"ForbiddenError",
	baseErrorFields,
	{ httpApiStatus: 403 },
) {
	override get message() {
		return this.error;
	}
}

export class NotFoundError extends Schema.TaggedError<NotFoundError>()(
	"NotFoundError",
	baseErrorFields,
	{ httpApiStatus: 404 },
) {
	override get message() {
		return this.error;
	}
}

export class MethodNotAllowedError extends Schema.TaggedError<MethodNotAllowedError>()(
	"MethodNotAllowedError",
	baseErrorFields,
	{ httpApiStatus: 405 },
) {
	override get message() {
		return this.error;
	}
}

export class ConflictError extends Schema.TaggedError<ConflictError>()(
	"ConflictError",
	baseErrorFields,
	{ httpApiStatus: 409 },
) {
	override get message() {
		return this.error;
	}
}

export class GoneError extends Schema.TaggedError<GoneError>()(
	"GoneError",
	baseErrorFields,
	{ httpApiStatus: 410 },
) {
	override get message() {
		return this.error;
	}
}

export class PreconditionFailedError extends Schema.TaggedError<PreconditionFailedError>()(
	"PreconditionFailedError",
	baseErrorFields,
	{ httpApiStatus: 412 },
) {
	override get message() {
		return this.error;
	}
}

export class PayloadTooLargeError extends Schema.TaggedError<PayloadTooLargeError>()(
	"PayloadTooLargeError",
	baseErrorFields,
	{ httpApiStatus: 413 },
) {
	override get message() {
		return this.error;
	}
}

export class UnsupportedMediaTypeError extends Schema.TaggedError<UnsupportedMediaTypeError>()(
	"UnsupportedMediaTypeError",
	baseErrorFields,
	{ httpApiStatus: 415 },
) {
	override get message() {
		return this.error;
	}
}

export class ClientClosedRequestError extends Schema.TaggedError<ClientClosedRequestError>()(
	"ClientClosedRequestError",
	baseErrorFields,
	{ httpApiStatus: 499 },
) {
	override get message() {
		return this.error;
	}
}

export class InternalServerError extends Schema.TaggedError<InternalServerError>()(
	"InternalServerError",
	baseErrorFields,
	{ httpApiStatus: 500 },
) {
	override get message() {
		return this.error;
	}
}

export class BadGatewayError extends Schema.TaggedError<BadGatewayError>()(
	"BadGatewayError",
	baseErrorFields,
	{ httpApiStatus: 502 },
) {
	override get message() {
		return this.error;
	}
}

export class ServiceUnavailableError extends Schema.TaggedError<ServiceUnavailableError>()(
	"ServiceUnavailableError",
	baseErrorFields,
	{ httpApiStatus: 503 },
) {
	override get message() {
		return this.error;
	}
}

export class GatewayTimeoutError extends Schema.TaggedError<GatewayTimeoutError>()(
	"GatewayTimeoutError",
	baseErrorFields,
	{ httpApiStatus: 504 },
) {
	override get message() {
		return this.error;
	}
}

export const AllApiErrors = [
	BadRequestError,
	ForbiddenError,
	NotFoundError,
	MethodNotAllowedError,
	ConflictError,
	GoneError,
	PreconditionFailedError,
	PayloadTooLargeError,
	UnsupportedMediaTypeError,
	ClientClosedRequestError,
	InternalServerError,
	BadGatewayError,
	ServiceUnavailableError,
	GatewayTimeoutError,
] as const;
