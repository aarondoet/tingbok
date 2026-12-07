<!-- The document title of a page: "<page title> · <site name>", or the site name alone. -->
<script lang="ts">
	import { documentTitleOf } from "#lib/site.ts";

	const { data }: { data: { title?: () => string } } = $props();
	const text = $derived(documentTitleOf(data));
</script>

<!-- The template literal makes the text a string for the compiler, so it adds no unreachable nullish fallback. -->
<svelte:head><title>{`${text}`}</title></svelte:head>
