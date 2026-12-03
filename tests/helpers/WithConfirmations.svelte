<!--
	Component tests: renders `component` beside `Confirmations`, as the root layout does, so the
	confirmation dialogs of its forms appear.
-->
<script lang="ts">
	import type { Component } from "svelte";
	import { Confirmations } from "@tingbok/plugin-sdk/ui";

	const { component: Inner }: { component: Component } = $props();
</script>

<Inner />
<Confirmations />
