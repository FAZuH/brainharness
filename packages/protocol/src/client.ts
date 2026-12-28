import { Api } from "./api.ts";

export const ClientApi = Api;

export const groupNames = {
	boot: "boot",
	events: "events",
	activity: "activity",
	jobs: "jobs",
	chats: "chats",
	graph: "graph",
	models: "models",
	providers: "providers",
	plugins: "plugins",
	settings: "settings",
	stt: "stt",
	themes: "themes",
} as const;
