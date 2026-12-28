/**
 * Canonical transcript view types hoisted into @brainharness/schema so
 * plugin-view-context and the UI view projector share one identity.
 */
import type { ToolResultMessage } from "@earendil-works/pi-ai";
import type { PracticeTargetAnnotation } from "./native-message-types.ts";
import type { PluginQuestionAnnotationRead } from "./plugin-questions.ts";
import type { PluginProblemSnapshot } from "./plugin-problems.ts";

export interface LhViewPart extends Record<string, unknown> {
	type: string;
	id?: string;
	text?: string;
	state?: string;
	toolCallId?: string;
	sourceMessageId?: string;
	sourceContentIndex?: number;
	pluginQuestion?: Exclude<PluginQuestionAnnotationRead, { status: "absent" }>;
	pluginProblem?: PluginProblemSnapshot;
	selectedProblem?: true;
	pluginConclusion?: { readonly statement: string; readonly resultMessageIndex: number };
	practiceTarget?: Pick<PracticeTargetAnnotation, "recordKindId" | "target"> | null;
	input?: unknown;
	output?: unknown;
	rawInput?: unknown;
	errorText?: string;
	result?: Pick<ToolResultMessage, "content" | "details" | "isError">;
	data?: unknown;
}

export interface LhViewMessage {
	id: string;
	role: "user" | "assistant";
	parts: LhViewPart[];
	metadata?: unknown;
}

export interface LiveExecution {
	isError: boolean;
	output?: unknown;
	errorText?: string;
	result?: Pick<ToolResultMessage, "content" | "details" | "isError">;
}

export interface LiveTurnState {
	executions: ReadonlyMap<string, LiveExecution>;
	inFlight: boolean;
	streamingIds: ReadonlySet<string>;
}
