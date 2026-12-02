<!-- Gallery: every badge colour, one with an icon. -->
<script lang="ts">
	import Badge from "./Badge.svelte";
	import Icon from "./Icon.svelte";
</script>

<div class="flex flex-wrap gap-1">
	<Badge>Planned</Badge>
	<Badge color="primary">In progress</Badge>
	<Badge color="success">Published</Badge>
	<Badge color="warning">
		{#snippet icon()}<Icon name="warning" />{/snippet}
		Draft
	</Badge>
	<Badge color="danger">Overdue</Badge>
</div>
