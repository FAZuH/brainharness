/** POST starts the explicit model download; DELETE cancels or removes it. */
import { localSttDownloadResponse, localSttRemoveResponse } from "../../../../../runtime/index.ts";


export function POST() {
	return localSttDownloadResponse();
}

export function DELETE() {
	return localSttRemoveResponse();
}
