<!--
	A host component that plugins may replace. Each override of `key` renders in place of `component`
	and receives the one below it as `Original`, so it can decorate what it replaces. Without a client
	runtime the host component renders.
-->
<script lang="ts" generics="Key extends ReplaceableComponent">
	import { type Component, getContext } from "svelte";
	import type {
		ReplaceableComponent,
		ReplaceableProps,
	} from "@tingbok/plugin-sdk";
	import { RUNTIME_CONTEXT } from "@tingbok/plugin-sdk/client";
	import { chainOf } from "./chain.ts";
	import type { ClientRuntime } from "./runtime.ts";

	type Props = {
		key: Key;
		component: Component<ReplaceableProps[Key]>;
		props: ReplaceableProps[Key];
	};
	const { key, component, props }: Props = $props();

	const runtime = getContext<ClientRuntime | undefined>(RUNTIME_CONTEXT);
	const Top = $derived(
		runtime ? chainOf(runtime.overrides(key), component) : component,
	);
</script>

<Top {...props} />
