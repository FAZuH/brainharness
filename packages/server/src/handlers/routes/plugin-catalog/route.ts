import { communityPluginCatalog } from "../../../runtime/index.ts";

export function GET(request: Request) { return communityPluginCatalog.list(request); }
