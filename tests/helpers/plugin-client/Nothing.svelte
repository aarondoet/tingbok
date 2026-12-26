<!-- Test helper: a plugin's component that has nothing to show, unless told to. -->
<script lang="ts">
	const { shown = false }: { shown?: boolean } = $props();
</script>

{#if shown}<p>Something</p>{/if}
