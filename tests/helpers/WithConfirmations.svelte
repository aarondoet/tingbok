<!--
	Component tests: renders `component` (with the other props it is given) beside `Confirmations`, as
	the root layout does, so the confirmation dialogs of its forms appear.
-->
<script lang="ts">
	import type { Component } from "svelte";
	import { Confirmations } from "@tingbok/plugin-sdk/ui";

	// The page under test takes its own props, so any component with props is accepted.
	// eslint-disable-next-line @typescript-eslint/no-explicit-any -- any props
	type Props = { component: Component<any> } & Record<string, unknown>;
	const { component: Inner, ...props }: Props = $props();
</script>

<Inner {...props} />
<Confirmations />
