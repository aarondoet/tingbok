<!-- Binds to a component given as a prop and shows the bound value. -->
<script lang="ts">
	import type LazyInput from "./LazyInput.svelte";

	const { Input, label }: { Input: typeof LazyInput; label: string } = $props();
	let value = $state("first");
</script>

<Input {label} bind:value />
<output>{value}</output>
