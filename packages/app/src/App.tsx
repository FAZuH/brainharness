import * as React from "react";
import { BrowserRouter, Navigate, Route, Routes, useParams, useSearchParams } from "react-router";
import type { BootSeed, ChatDetailResponse } from "@brainharness/schema/effect-schemas";
import type { PluginInfo } from "@brainharness/schema/plugins";
import { isPluginSessionKindId, parsePluginKindId } from "@brainharness/schema/session-kinds";
import { AppShell, SidebarProvider } from "@/components/sidebar";
import { ActivityProvider } from "@/components/activity-dock";
import { ServerEventsProvider } from "@/components/server-events";
import { AppearanceProvider } from "@/components/settings/appearance";
import UpdateBanner from "@/components/update-banner";
import { PluginsProvider } from "@/components/plugins";
import { Home } from "@/components/home";
import { NewSession } from "@/components/new-session";
import { ChatFromSeed } from "@/components/chat";
import { ComposerModelDisplay } from "@/components/model-picker";
import { PluginViewScreen } from "@/components/plugin-view";
import { serializeSessionSeed } from "@/components/session-seed";
import { fallbackBootSeed, fetchBootSeed } from "@/lib/boot";
import { getApiClient } from "@/lib/api-client";

const BootContext = React.createContext<{
	boot: BootSeed;
	refreshBoot: () => Promise<BootSeed>;
}>({
	boot: fallbackBootSeed(),
	refreshBoot: () => fetchBootSeed(),
});

function useBoot() {
	return React.useContext(BootContext);
}

function HomeRoute() {
	const { boot, refreshBoot } = useBoot();
	React.useEffect(() => {
		void refreshBoot().catch(() => {});
	}, [refreshBoot]);
	return (
		<ComposerModelDisplay seed={boot.modelDisplay as React.ComponentProps<typeof ComposerModelDisplay>["seed"]}>
			<Home initialConfigured={boot.configured} rendering={boot.graphRendering} />
		</ComposerModelDisplay>
	);
}

type DraftKind = React.ComponentProps<typeof NewSession>["initialKind"];

function NewSessionRoute() {
	const { boot, refreshBoot } = useBoot();
	const [searchParams] = useSearchParams();
	const modeParam = searchParams.get("mode");
	const kindParam = searchParams.get("kind");
	const pluginKind = isPluginSessionKindId(kindParam) ? kindParam : null;
	const [resolvedKind, setResolvedKind] = React.useState<{ key: string; value: DraftKind } | null>(null);

	React.useEffect(() => {
		void refreshBoot().catch(() => {});
	}, [refreshBoot]);

	React.useEffect(() => {
		if (!pluginKind) return;
		let cancelled = false;
		void (async () => {
			try {
				const res = await getApiClient().plugins.list.raw();
				const data = res.ok ? ((await res.json()) as { plugins?: PluginInfo[] }) : {};
				const plugins = Array.isArray(data.plugins) ? data.plugins : [];
				const parsed = parsePluginKindId(pluginKind);
				const owner = parsed ? plugins.find((p) => p.id === parsed.pluginId) : undefined;
				const summary = owner?.status === "active"
					? owner.sessionKinds?.find((k) => k.id === pluginKind)
					: undefined;
				if (cancelled) return;
				if (summary) {
					setResolvedKind({
						key: pluginKind,
						value: {
							label: summary.label,
							pluginName: owner?.manifest?.name ?? owner?.id ?? parsed?.pluginId ?? pluginKind,
							available: true,
							shape: summary.shape,
							record: summary.record,
						},
					});
				} else {
					setResolvedKind({
						key: pluginKind,
						value: {
							label: null,
							pluginName: owner?.manifest?.name ?? parsed?.pluginId ?? pluginKind,
							available: false,
						},
					});
				}
			} catch {
				if (cancelled) return;
				const parsed = parsePluginKindId(pluginKind);
				setResolvedKind({
					key: pluginKind,
					value: {
						label: null,
						pluginName: parsed?.pluginId ?? pluginKind,
						available: false,
					},
				});
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [pluginKind]);

	const initialKind = pluginKind && resolvedKind?.key === pluginKind ? resolvedKind.value : undefined;
	if (pluginKind && !initialKind) {
		return <div className="flex h-full items-center justify-center text-sm text-muted-foreground">Loading…</div>;
	}

	return (
		<ComposerModelDisplay seed={boot.modelDisplay as React.ComponentProps<typeof ComposerModelDisplay>["seed"]}>
			<NewSession
				initialConfigured={boot.configured}
				mode={pluginKind ?? (modeParam === "practice" ? "practice" : "teach")}
				initialKind={initialKind}
			/>
		</ComposerModelDisplay>
	);
}

function ChatRoute() {
	const { id } = useParams<{ id: string }>();
	const [searchParams] = useSearchParams();
	const prompt = searchParams.get("prompt") ?? undefined;
	const { boot } = useBoot();
	const [state, setState] = React.useState<
		| { status: "loading"; id: string }
		| { status: "not-found"; id: string }
		| { status: "error"; id: string; message: string }
		| { status: "ready"; id: string; chat: ChatDetailResponse; seedJson: string }
	>({ status: "loading", id: id ?? "" });

	React.useEffect(() => {
		if (!id) {
			setState({ status: "not-found", id: "" });
			return;
		}
		let cancelled = false;
		setState({ status: "loading", id });
		void (async () => {
			try {
				const res = await getApiClient().chats.get.raw({ id });
				if (cancelled) return;
				if (res.status === 404) {
					setState({ status: "not-found", id });
					return;
				}
				if (!res.ok) {
					setState({ status: "error", id, message: `Failed to load session (${res.status})` });
					return;
				}
				const chat = (await res.json()) as ChatDetailResponse;
				if (cancelled) return;
				const seedJson = serializeSessionSeed({
					messages: chat.messages,
					jobs: chat.jobs ?? [],
					modelDisplay: (chat.modelDisplay ?? boot.modelDisplay) as React.ComponentProps<typeof ComposerModelDisplay>["seed"],
				});
				setState({ status: "ready", id, chat, seedJson });
			} catch (err) {
				if (cancelled) return;
				setState({ status: "error", id, message: err instanceof Error ? err.message : "Failed to load session" });
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [id, boot.modelDisplay]);

	if (state.status === "loading" || state.id !== id) {
		return <div className="flex h-full items-center justify-center text-sm text-muted-foreground">Loading…</div>;
	}
	if (state.status === "not-found") {
		return <NotFoundView />;
	}
	if (state.status === "error") {
		return <div className="flex h-full items-center justify-center text-sm text-destructive">{state.message}</div>;
	}
	const { chat, seedJson } = state;
	const kindStatus = chat.sessionKind;
	return (
		<ChatFromSeed
			key={chat.id}
			chatId={chat.id}
			title={chat.title}
			kind={chat.kind ?? "teach"}
			{...(kindStatus && !kindStatus.available && kindStatus.reason ? { initialKindUnavailable: kindStatus.reason } : {})}
			initialShape={kindStatus?.shape}
			initialKindAppearance={
				kindStatus && kindStatus.available && kindStatus.label
					? { label: kindStatus.label, icon: kindStatus.icon }
					: undefined
			}
			pluginRecordBoundPractice={chat.pluginRecordBoundPractice ?? false}
			hasRecord={chat.hasRecord ?? chat.kind !== "practice"}
			seedJson={seedJson}
			initialError={chat.turnError ?? undefined}
			initialConfigured={boot.configured}
			initialPrompt={prompt}
			initiallyInFlight={chat.turnInFlight}
			initiallyCompacting={chat.compacting}
		/>
	);
}

function PluginRoute() {
	const { pluginId, viewId } = useParams<{ pluginId: string; viewId: string }>();
	if (!pluginId || !viewId) return <NotFoundView />;
	return <PluginViewScreen pluginId={pluginId} viewId={viewId} />;
}

function NotFoundView() {
	return (
		<div className="flex h-full flex-col items-center justify-center gap-2 text-sm text-muted-foreground">
			<div className="font-medium text-foreground">Not found</div>
			<a href="/" className="underline">Go home</a>
		</div>
	);
}

export function App({ initialBoot }: { initialBoot: BootSeed | null }) {
	const [boot, setBoot] = React.useState<BootSeed>(() => initialBoot ?? fallbackBootSeed());
	const refreshBoot = React.useCallback(async () => {
		const next = await fetchBootSeed();
		setBoot(next);
		return next;
	}, []);
	const bootValue = React.useMemo(() => ({ boot, refreshBoot }), [boot, refreshBoot]);

	return (
		<BootContext.Provider value={bootValue}>
			<BrowserRouter>
				<ServerEventsProvider>
					<PluginsProvider>
						<AppearanceProvider initialAppearance={boot.appearance} initialTheme={boot.theme}>
							<SidebarProvider>
								<ActivityProvider>
									<AppShell>
										<Routes>
											<Route path="/" element={<HomeRoute />} />
											<Route path="/chat/new" element={<NewSessionRoute />} />
											<Route path="/chat/:id" element={<ChatRoute />} />
											<Route path="/plugins/:pluginId/:viewId" element={<PluginRoute />} />
											<Route path="/settings" element={<Navigate to="/chat/new" replace />} />
											<Route path="*" element={<NotFoundView />} />
										</Routes>
									</AppShell>
								</ActivityProvider>
							</SidebarProvider>
						</AppearanceProvider>
					</PluginsProvider>
				</ServerEventsProvider>
				<UpdateBanner />
			</BrowserRouter>
		</BootContext.Provider>
	);
}
