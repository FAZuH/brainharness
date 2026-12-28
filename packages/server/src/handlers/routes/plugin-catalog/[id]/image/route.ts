import { communityPluginCatalog } from "../../../../../runtime/index.ts";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
	return communityPluginCatalog.readmeImage((await context.params).id, request);
}
