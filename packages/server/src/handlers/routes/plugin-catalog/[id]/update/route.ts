import { communityPluginCatalog } from "../../../../../runtime/index.ts";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
	return communityPluginCatalog.updateSettings((await context.params).id, request);
}
export async function PUT(request: Request, context: { params: Promise<{ id: string }> }) {
	return communityPluginCatalog.setAutomaticUpdates((await context.params).id, request);
}
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
	return communityPluginCatalog.stageUpdate((await context.params).id, request);
}
