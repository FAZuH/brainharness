import React, { type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { InteractionLayersProvider } from "../packages/app/src/components/interaction-layers.tsx";

/** Thin standalone renders share the same interaction context as AppShell. */
export function renderWithInteractionLayers(node: ReactNode) {
	return renderToStaticMarkup(<MemoryRouter><InteractionLayersProvider>{node}</InteractionLayersProvider></MemoryRouter>);
}
