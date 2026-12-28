import { handleChatRequest } from "../../../runtime/index.ts";

export async function POST(req: Request) {
	return handleChatRequest(req);
}
