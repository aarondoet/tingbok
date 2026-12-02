/** The `Temporal` namespace object, as the runtime or the polyfill provides it. */
export type TemporalNamespace = typeof globalThis.Temporal;

/**
 * Returns the runtime's own `Temporal` when it has one, and otherwise loads `temporal-polyfill`.
 * The polyfill is imported only when it is needed, so runtimes with native `Temporal` never load it.
 */
export async function pickTemporal(
	native: TemporalNamespace | undefined,
	loadPolyfill: () => Promise<{ Temporal: unknown }>,
): Promise<TemporalNamespace> {
	if (native) return native;
	const { Temporal } = await loadPolyfill();
	return Temporal as TemporalNamespace;
}

/** Loads `temporal-polyfill`. */
export const loadPolyfill = (): Promise<{ Temporal: unknown }> =>
	import("temporal-polyfill");
