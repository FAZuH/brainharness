import { fileURLToPath } from "node:url";
import { NodeFileSystem } from "@effect/platform-node";
import { Effect } from "effect";
import { compile, emitEffectImported, emitPromise, write } from "../../httpapi-codegen/src/index.ts";
import { ClientApi, groupNames } from "../../protocol/src/client.ts";

const contract = compile(ClientApi, { groupNames });

const promiseOutput = emitPromise(contract, {
	sseModule: "../sse.js",
	outputTypes: {
		"boot.get": {
			name: "BootSeed",
			import: 'import type { BootSeed } from "@brainharness/schema"',
		},
		"jobs.list": {
			name: "{ readonly jobs: ReadonlyArray<DispatchJobStatus>; readonly turnInFlight: boolean }",
			import: 'import type { DispatchJobStatus } from "@brainharness/schema"',
		},
		"chats.list": {
			name: "ReadonlyArray<ChatListItem>",
			import: 'import type { ChatListItem } from "@brainharness/schema"',
		},
		"graph.get": {
			name: "GraphSnapshot",
			import: 'import type { GraphSnapshot } from "@brainharness/schema"',
		},
		"models.list": {
			name: "ModelCatalogResponse",
			import: 'import type { ModelCatalogResponse } from "@brainharness/schema"',
		},
		"models.refresh": {
			name: "ModelCatalogRefreshResponse",
			import: 'import type { ModelCatalogRefreshResponse } from "@brainharness/schema"',
		},
		"settings.get": {
			name: "UserSettings",
			import: 'import type { UserSettings } from "@brainharness/schema"',
		},
		"themes.list": {
			name: "{ readonly themes: ReadonlyArray<Theme> }",
			import: 'import type { Theme } from "@brainharness/schema"',
		},
		"themes.create": {
			name: "{ readonly theme: Theme }",
			import: 'import type { Theme } from "@brainharness/schema"',
		},
	},
});

const effectOutput = emitEffectImported(contract, {
	module: "@brainharness/protocol/client",
	api: "ClientApi",
});

await Effect.runPromise(
	Effect.all(
		[
			write(promiseOutput, fileURLToPath(new URL("../src/promise/generated", import.meta.url))),
			write(effectOutput, fileURLToPath(new URL("../src/effect/generated", import.meta.url))),
		],
		{ concurrency: 2, discard: true },
	).pipe(Effect.provide(NodeFileSystem.layer)),
);

console.log(
	`Generated ${promiseOutput.operations.length} operations across ${contract.groups.length} groups.`,
);
