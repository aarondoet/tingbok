<!-- Test helper: a component of a plugin that fails while it renders. -->
<script lang="ts">
	const { data }: { data?: { title: string } } = $props();
	const title = data!.title;
</script>

<p>{title}</p>
