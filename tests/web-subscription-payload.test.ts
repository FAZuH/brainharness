/** Exercise the real payload verifier against synthetic dist/server fixtures, never the repo payload. */
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { verifyServerPayload } from "../scripts/build-server.mjs";

for (const name of ["chatgpt-credentials.json", "github-copilot-credentials.json", "xai-credentials.json"]) {
	for (const secret of [name, `${name}.fixture.tmp`]) test(`payload verifier refuses web credentials: ${secret}`, () => {
		const root = mkdtempSync(path.join(tmpdir(), "lh-sub-payload-"));
		const out = path.join(root, "dist", "server");
		try {
			mkdirSync(out, { recursive: true });
			writeFileSync(path.join(out, "index.js"), "// fixture");
			writeFileSync(path.join(out, secret), "fixture-not-real-credentials", { mode: 0o600 });
			assert.throws(
				() => verifyServerPayload({ root, out }),
				(err: unknown) => err instanceof Error && err.message.includes(`REFUSING: dist/server contains secret file: ${secret}`),
			);
		} finally { rmSync(root, { recursive: true, force: true }); }
	});
}
