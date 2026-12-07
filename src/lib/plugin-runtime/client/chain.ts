/*
 * The chain of overrides of a replaceable component: each override receives the layer below it as
 * `Original`, and the host's component is the innermost. A `Layer` component does the rendering;
 * this module only builds the component values, so a replaceable component can `$derived` them.
 */
import type { Component } from "svelte";
import Layer from "./Layer.svelte";
import type { AnyComponent, OverrideLayer } from "./runtime.ts";

// A component value is a function of an anchor and props; a `Layer` is called the way the compiled
// template calls a component, with the anchor it is given and the props it is given.
type Render = (anchor: unknown, props: Record<string, unknown>) => unknown;

function layerOf(layer: OverrideLayer, original: AnyComponent): AnyComponent {
	const render: Render = (anchor, props) =>
		(Layer as unknown as Render)(anchor, {
			plugin: layer.plugin,
			component: layer.component,
			original,
			props,
		});
	return render as unknown as Component<Record<string, unknown>>;
}

/** The outermost component of `layers` over `base`; without layers, `base` itself. */
export function chainOf(
	layers: readonly OverrideLayer[],
	base: AnyComponent,
): AnyComponent {
	return layers.reduce<AnyComponent>(
		(original, layer) => layerOf(layer, original),
		base,
	);
}
