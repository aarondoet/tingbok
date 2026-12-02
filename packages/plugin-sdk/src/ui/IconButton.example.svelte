<!-- Gallery: an icon-only button and a disabled one. -->
<script lang="ts">
	import IconButton from "./IconButton.svelte";
</script>

{#snippet close()}
	<svg viewBox="0 0 16 16" class="fill-current">
		<path
			d="M4.3 3.2 8 6.9l3.7-3.7 1.1 1.1L9.1 8l3.7 3.7-1.1 1.1L8 9.1l-3.7 3.7-1.1-1.1L6.9 8 3.2 4.3z"
		/>
	</svg>
{/snippet}

<div class="flex gap-1">
	<IconButton label="Close" icon={close} />
	<IconButton label="Close (unavailable)" icon={close} disabled />
</div>
