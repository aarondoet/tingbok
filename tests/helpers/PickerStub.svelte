<!-- Test helper: stands in for the person picker of `builtin:people`. -->
<script lang="ts">
	let { selected = $bindable([]) }: { selected?: object[] } = $props();
</script>

<!-- eslint-disable-next-line tingbok/no-svelte-raw-text -- a test helper -->
<button onclick={() => (selected = [{ value: "person:P-33", label: "Cleo" }])}>
	Pick Cleo
</button>
