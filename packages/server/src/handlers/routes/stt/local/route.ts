/** GET /api/stt/local — managed model state, independent of engine selection. */
import { localSttStatusResponse } from "../../../../runtime/index.ts";


export function GET() {
	return localSttStatusResponse();
}
