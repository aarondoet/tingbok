/*
 * The navigation of SvelteKit (`$app/navigation`), as no-ops. The SDK's settings form imports it for
 * its unsaved-changes guard; a plugin's tests render outside SvelteKit, where nothing navigates. The
 * testkit's Vite preset aliases the import to this module.
 */
export function goto(): Promise<void> {
	return Promise.resolve();
}

export function beforeNavigate(): void {}

export function afterNavigate(): void {}

export function onNavigate(): void {}

export function invalidateAll(): Promise<void> {
	return Promise.resolve();
}
