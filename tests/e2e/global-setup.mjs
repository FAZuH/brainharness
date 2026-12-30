import { build, serverKind } from "../../.agents/skills/verify-brainharness/scripts/lib.mjs";

export default function globalSetup() {
	build(serverKind());
}
