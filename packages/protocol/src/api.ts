import { HttpApi, OpenApi } from "effect/http-api";
import { ActivityGroup } from "./groups/activity.ts";
import { BootGroup } from "./groups/boot.ts";
import { ChatsGroup } from "./groups/chats.ts";
import { EventsGroup } from "./groups/events.ts";
import { GraphGroup } from "./groups/graph.ts";
import { JobsGroup } from "./groups/jobs.ts";
import { ModelsGroup } from "./groups/models.ts";
import { PluginsGroup } from "./groups/plugins.ts";
import { ProvidersGroup } from "./groups/providers.ts";
import { SettingsGroup } from "./groups/settings.ts";
import { SttGroup } from "./groups/stt.ts";
import { ThemesGroup } from "./groups/themes.ts";

export const Api = HttpApi.make("brainharness")
	.add(BootGroup)
	.add(EventsGroup)
	.add(ActivityGroup)
	.add(JobsGroup)
	.add(ChatsGroup)
	.add(GraphGroup)
	.add(ModelsGroup)
	.add(ProvidersGroup)
	.add(PluginsGroup)
	.add(SettingsGroup)
	.add(SttGroup)
	.add(ThemesGroup)
	.annotateMerge(
		OpenApi.annotations({
			title: "BrainHarness API",
			version: "0.9.3",
			description: "Effect HttpApi contract for BrainHarness server routes.",
		}),
	);

export type BrainHarnessApi = typeof Api;
