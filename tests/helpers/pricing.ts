import { calculateCost, type Api, type Model, type Usage } from "@earendil-works/pi-ai";
import { getBuiltinModels } from "@earendil-works/pi-ai/providers/all";
import { CUSTOM_PROVIDER } from "@brainharness/schema/auth-keys";
import { CLAUDE_CODE_PROVIDER } from "@brainharness/schema/contracts/claude-code";
import { ANTIGRAVITY_PROVIDER } from "@brainharness/schema/contracts/antigravity";
import type { CallUsage, ChatRecord, JobRecord, TurnUsage } from "@brainharness/schema/contracts";
import { isSubscriptionModel, sessionCost as foldSessionCost, turnCost as foldTurnCost, jobCost as foldJobCost } from "@brainharness/util/prices";

const builtinModels = getBuiltinModels as (provider: string) => readonly Model<Api>[];

function catalogModel(id: string) {
	const colon = id.indexOf(":");
	if (colon < 0 || isSubscriptionModel(id) || [CLAUDE_CODE_PROVIDER, ANTIGRAVITY_PROVIDER, CUSTOM_PROVIDER.id].includes(id.slice(0, colon))) return undefined;
	return builtinModels(id.slice(0, colon)).find((model) => model.id === id.slice(colon + 1));
}

export function callCost(call: Partial<CallUsage>, modelId: string): number | null {
	const model = catalogModel(modelId);
	if (!model || call.inputTokens === undefined || call.outputTokens === undefined) return null;
	const input = call.inputTokens;
	const output = call.outputTokens;
	const cacheRead = call.cacheReadTokens ?? 0;
	const cacheWrite = call.cacheWriteTokens ?? 0;
	const cacheWrite1h = call.cacheWrite1hTokens ?? 0;
	if ([input, output, cacheRead, cacheWrite, cacheWrite1h].some((v) => !Number.isFinite(v) || v < 0) || cacheWrite1h > cacheWrite) return null;
	if (cacheWrite > 0 && call.cacheWrite1hTokens === undefined &&
		[model.cost, ...(model.cost.tiers ?? [])].some((rate) => rate.cacheWrite !== 2 * rate.input)) return null;
	const usage: Usage = {
		input, output, cacheRead, cacheWrite, cacheWrite1h,
		totalTokens: input + output + cacheRead + cacheWrite,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	};
	const total = calculateCost(model, usage).total;
	return Number.isFinite(total) && total >= 0 ? total : null;
}

export function turnCost(turn: TurnUsage): number | null {
	return foldTurnCost(turn, callCost);
}
export function sessionCost(record: Pick<ChatRecord, "turns">) {
	return foldSessionCost(record, callCost);
}
export function jobCost(job: Pick<JobRecord, "usage">): number | null {
	const usage = job.usage;
	if (!usage || usage.steps < 1) return null;
	const hasCalls = usage.calls?.length === usage.steps;
	if (!hasCalls && usage.steps > 1 && catalogModel(usage.model)?.cost.tiers?.length) return null;
	return foldJobCost(job, callCost);
}
