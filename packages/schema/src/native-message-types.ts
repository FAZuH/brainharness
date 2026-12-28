/**
 * Canonical native message wire types hoisted into @brainharness/schema so
 * contracts, ports, plugins, util, core, server, and app share one identity
 * without cycles.
 */
import type { AssistantMessage, ToolResultMessage, UserMessage } from "@earendil-works/pi-ai";
import type { PluginSubmissionOccurrence } from "./plugin-submissions.ts";
import type { PluginQuestionOccurrence, PluginQuestionOccurrenceMap } from "./plugin-questions.ts";
import type { SelectedPracticeCloseAck, SelectedPracticePoseAck } from "./plugin-practice.ts";

export interface LhMarkerMessage {
	/** Record identity (pi messages carry no id). */
	id: string;
	role: "custom";
	customType:
		| "graph-context"
		| "probe-handoff"
		| "subagent-steer"
		| "subagent-abort"
		| "plan-block"
		| "practice-thinking"
		| "plugin-problem-submission"
		| "practice-next"
		| "problem-dismissed"
		| "selected-practice-dismissed"
		| "compaction"
		| "side-question"
		| "side-question-told";
	/** The model-facing text ("" for plan blocks — UI-only). */
	content: string;
	display: boolean;
	/** Per-customType UI payload. */
	details: unknown;
	timestamp: number;
}

declare module "@earendil-works/pi-agent-core" {
	interface CustomAgentMessages {
		lhMarker: LhMarkerMessage;
	}
}

/** Accepted identity on the clean result of an exact bound practice pose. */
export interface PracticeTargetAnnotation {
	readonly occurrence: PluginSubmissionOccurrence;
	readonly recordKindId: string;
	readonly target?: readonly string[];
}

/** A record message: a native pi message (or our marker) plus the record id. */
export type LhMessage = (UserMessage | AssistantMessage | ToolResultMessage | LhMarkerMessage) & {
	id: string;
	cliContextWindow?: number;
	cliContextUsed?: number;
	lhQuestions?: PluginQuestionOccurrenceMap;
	lhQuestionOccurrence?: PluginQuestionOccurrence;
	lhPracticeTarget?: PracticeTargetAnnotation;
	lhPracticePose?: SelectedPracticePoseAck;
	lhPracticeClose?: SelectedPracticeCloseAck;
	lhPracticeAttempt?: PluginQuestionOccurrence;
	lhPracticePoseAttempts?: readonly number[];
	lhPracticeCloseAttempts?: readonly number[];
};
