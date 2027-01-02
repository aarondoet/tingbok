/*
 * `lazy`: a component whose code the browser loads when it is first rendered. `Lazy.svelte` waits for it;
 * this module only builds the component value, so it can be registered wherever a component goes.
 */
import type { Component } from "svelte";
import Lazy from "./Lazy.svelte";
import type { AnyComponent } from "./runtime.ts";

// A component value is a function of an anchor and props, called the way the compiled template calls one
// (as in chain.ts).
type Render = (anchor: unknown, props: Record<string, unknown>) => unknown;

/**
 * A component that is loaded when a page first shows it, so that it costs the other pages nothing:
 *
 * ```ts
 * const MotionsPage = lazy(() => import("./MotionsPage.svelte"));
 * ```
 *
 * It takes the props and bindings of the component it loads, and the server renders it as any other. Only
 * `bind:this` does not reach the component behind it. A load that failed is tried again at the next render.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- a component of any props, exports and bindings
export function lazy<Loaded extends Component<any, any, any>>(
	load: () => Promise<{ default: Loaded }>,
): Loaded {
	let loading: Promise<AnyComponent> | undefined;
	const once = () =>
		(loading ??= load().then(
			(module) => module.default as AnyComponent,
			(error: unknown) => {
				loading = undefined;
				throw error;
			},
		));
	const render: Render = (anchor, props) =>
		(Lazy as unknown as Render)(anchor, { load: once, props });
	return render as unknown as Loaded;
}
