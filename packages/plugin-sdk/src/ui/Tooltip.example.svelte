<!-- Gallery: a tooltip on an icon button. -->
<script lang="ts">
	import Icon from "./Icon.svelte";
	import IconButton from "./IconButton.svelte";
	import Tooltip from "./Tooltip.svelte";
</script>

<Tooltip text="Closes without saving">
	{#snippet trigger(props)}
		<IconButton label="Close" {...props}>
			{#snippet icon()}<Icon name="close" />{/snippet}
		</IconButton>
	{/snippet}
</Tooltip>
