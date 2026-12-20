<!-- Gallery: an empty list with an explanation and an action. -->
<script lang="ts">
	import A from "./A.svelte";
	import EmptyState from "./EmptyState.svelte";
	import Icon from "./Icon.svelte";
</script>

<EmptyState title="No protocols yet">
	{#snippet icon()}<Icon name="calendar" />{/snippet}
	Protocols of this meeting type appear here.
	{#snippet action()}<A standalone href="#new">
			Create the first protocol
		</A>{/snippet}
</EmptyState>
