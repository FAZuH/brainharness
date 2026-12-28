export { CLAUDE_CODE_PROVIDER } from "@brainharness/schema/contracts/claude-code";

export const CLAUDE_CODE_API = "claude-code-cli";

export enum ClaudeCodeError {
	CliNotFound = "claude CLI not found",
	NotSignedIn = "not signed in",
}
