/*
 * The paths of SvelteKit (`$app/paths`), for an app without routes at the root of its site. The form of the
 * SDK's settings imports it for its unsaved-changes guard (since its version 4.1). The testkit's Vite preset
 * aliases the import to this module.
 */
export const base = "";

export const assets = "";

export function resolve(path: string): string {
	return path;
}

/** No address belongs to a route: a plugin's tests render outside SvelteKit. */
export function match(): Promise<null> {
	return Promise.resolve(null);
}
