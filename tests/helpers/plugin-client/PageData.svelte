<!-- Test helper: a page that renders the data it is given, so that the data reaches the page. -->
<script lang="ts">
	const { data }: { data?: unknown } = $props();
</script>

<span data-page-data>{JSON.stringify(data)}</span>
