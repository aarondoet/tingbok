<!--
	The search-engine and sharing head of a page (§10.9), rendered on the server so that it is complete
	without JavaScript: description, canonical, robots, Open Graph and further tags, JSON-LD, the icons
	and the links to other forms of the content (feeds). The title is rendered here only when the head carries one (public pages); other pages set it
	through `DocumentTitle` or the app frame.
-->
<script lang="ts">
	import type { HeadData } from "#lib/seo/head-data.ts";

	const { seo }: { seo: HeadData | undefined } = $props();
</script>

<svelte:head>
	{#if seo}
		{#if seo.title}<title>{`${seo.title}`}</title>{/if}
		{#if seo.description}<meta
				name="description"
				content={seo.description}
			/>{/if}
		<link rel="canonical" href={seo.canonical} />
		<meta name="robots" content={seo.robots} />
		{#each seo.tags as tag, index (index)}
			{#if tag.property}
				<meta property={tag.property} content={tag.content} />
			{:else}
				<meta name={tag.name} content={tag.content} />
			{/if}
		{/each}
		{#each seo.icons as icon (icon.rel)}
			<link
				rel={icon.rel}
				href={icon.href}
				type={icon.type}
				sizes={icon.sizes}
			/>
		{/each}
		{#each seo.links as link (link.href)}
			<link
				rel={link.rel}
				type={link.type}
				href={link.href}
				title={link.title}
			/>
		{/each}
		{#if seo.jsonLd}
			<!-- eslint-disable-next-line svelte/no-at-html-tags, tingbok/no-svelte-raw-text -- the serialiser escapes everything that could close the script element -->
			{@html `<script type="application/ld+json">${seo.jsonLd}</script>`}
		{/if}
	{/if}
</svelte:head>
