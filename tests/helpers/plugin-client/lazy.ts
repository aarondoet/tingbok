/*
 * For tests of what a plugin's client entry registers: its components are wrapped in `lazy`, so they are not
 * the imported ones. A test file mocks the SDK's client module with `recordingLazy`:
 *
 *   vi.mock("@tingbok/plugin-sdk/client", async (original) =>
 *     (await import("../../tests/helpers/plugin-client/lazy.ts")).recordingLazy(original),
 *   );
 *
 * and compares `await loaded(added)`, which has the components themselves.
 */
type Load = () => Promise<{ default: unknown }>;

const loads = new Map<unknown, Load>();

/** The module with a `lazy` that remembers what each component loads; it still renders as before. */
export async function recordingLazy(
	original: () => Promise<unknown>,
): Promise<object> {
	const real = (await original()) as { lazy: (load: Load) => unknown };
	return {
		...real,
		lazy: (load: Load) => {
			const component = real.lazy(load);
			loads.set(component, load);
			return component;
		},
	};
}

/** A copy of `value` with every lazy component in its arrays and plain objects loaded. */
export async function loaded(value: unknown): Promise<unknown> {
	const load = loads.get(value);
	if (load) return (await load()).default;
	if (Array.isArray(value)) return Promise.all(value.map(loaded));
	if (
		typeof value === "object" &&
		value !== null &&
		Object.getPrototypeOf(value) === Object.prototype
	) {
		return Object.fromEntries(
			await Promise.all(
				Object.entries(value).map(async ([key, entry]) => [
					key,
					await loaded(entry),
				]),
			),
		);
	}
	return value;
}
