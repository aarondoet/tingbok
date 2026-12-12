<!--
	The document title of a page: "<page title> · <site name>", or the site name alone. A page whose
	head comes from the SEO module (`seo.title`, the public pages) gets its title from `SeoHead`.
-->
<script lang="ts">
	import { documentTitleOf } from "#lib/site.ts";

	const {
		data,
	}: {
		data: { title?: () => string; siteName?: string; seo?: { title?: string } };
	} = $props();
	const text = $derived(documentTitleOf(data));
</script>

<!-- The template literal makes the text a string for the compiler, so it adds no unreachable nullish fallback. -->
<svelte:head>
	{#if !data.seo?.title}<title>{`${text}`}</title>{/if}
</svelte:head>
