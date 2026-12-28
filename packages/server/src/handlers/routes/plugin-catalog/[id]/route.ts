import { communityPluginCatalog } from "../../../../runtime/index.ts";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
	return communityPluginCatalog.readme((await context.params).id, request);
}
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
	return communityPluginCatalog.install((await context.params).id, request);
}
export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
	return communityPluginCatalog.uninstall((await context.params).id, request);
}
