/**
 * Job steer helpers that depend on @brainharness/util/native-messages.
 * Split out of @brainharness/schema/contracts/jobs so schema stays pure.
 */
import type { LhMessage } from "@brainharness/schema/native-message-types";
import type { SteerMessage } from "@brainharness/schema/contracts/jobs";
import { newHandoffMessage } from "./native-messages.ts";

export function buildProbeHandoffSteer(chatId: string): SteerMessage {
	return newHandoffMessage(chatId);
}

export function steerDelivered(messages: LhMessage[], steerId: string): boolean {
	return messages.some((m) => m.id === steerId);
}
