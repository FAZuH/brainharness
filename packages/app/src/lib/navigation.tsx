/**
 * Thin React Router navigation wrapper replacing `next/link` and
 * `next/navigation` inside `@brainharness/app`.
 */
import * as React from "react";
import { Link as RouterLink, useLocation, useNavigate, type LinkProps as RouterLinkProps } from "react-router";

export type LinkProps = Omit<RouterLinkProps, "to"> & {
	href: RouterLinkProps["to"];
	prefetch?: boolean;
	scroll?: boolean;
};

export const Link = React.forwardRef<HTMLAnchorElement, LinkProps>(function Link(
	{ href, prefetch: _prefetch, scroll: _scroll, ...rest },
	ref,
) {
	return <RouterLink ref={ref} to={href} {...rest} />;
});

export function usePathname(): string {
	return useLocation().pathname;
}

export interface AppRouterInstance {
	push(href: string, options?: { scroll?: boolean }): void;
	replace(href: string, options?: { scroll?: boolean }): void;
	back(): void;
	forward(): void;
	refresh(): void;
	prefetch(href: string): void;
}

export function useRouter(): AppRouterInstance {
	const navigate = useNavigate();
	return React.useMemo<AppRouterInstance>(
		() => ({
			push(href) {
				void navigate(href);
			},
			replace(href) {
				void navigate(href, { replace: true });
			},
			back() {
				void navigate(-1);
			},
			forward() {
				void navigate(1);
			},
			refresh() {
				window.dispatchEvent(new CustomEvent("lh:router-refresh"));
			},
			prefetch() {
				// No-op in client-side SPA.
			},
		}),
		[navigate],
	);
}
