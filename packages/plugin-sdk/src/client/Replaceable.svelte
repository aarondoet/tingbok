<!--
	A component that plugins may replace: one of the app, or one that a plugin declares in its manifest
	(`<plugin id>/<name>`). Each override of `key` renders in place of `component` and receives the one below
	it as `Original`, so it can decorate what it replaces. Outside the app the component itself renders.
-->
<script lang="ts" generics="Key extends ReplaceableComponent">
	import { type Component, getContext } from "svelte";
	import type {
		AllReplaceableProps,
		ReplaceableComponent,
	} from "../plugin/context.ts";
	import { chainOf } from "./chain.ts";
	import { type ClientAccess, RUNTIME_CONTEXT } from "./runtime.ts";

	type Props = {
		key: Key;
		component: Component<AllReplaceableProps[Key]>;
		props: AllReplaceableProps[Key];
	};
	const { key, component, props }: Props = $props();

	const runtime = getContext<ClientAccess | undefined>(RUNTIME_CONTEXT);
	const Top = $derived(
		runtime ? chainOf(runtime.overrides(key), component) : component,
	);
</script>

<Top {...props} />
