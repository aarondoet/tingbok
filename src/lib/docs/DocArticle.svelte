<!--
	A page of the documentation: the search, the title with its audience, the list of its sections and the text.
	The text is a sanitised tree, rendered on the server, so the page reads without JavaScript. Nothing in it
	scrolls sideways: code and tables wrap.
-->
<script lang="ts">
	import { A, Details, Heading } from "@tingbok/plugin-sdk/ui";
	import HastNodes from "#lib/editor/preview/HastNodes.svelte";
	import { m } from "#lib/i18n/generated/messages.js";
	import DocsSearch from "./DocsSearch.svelte";
	import type { DocsPage } from "./library.ts";

	type Props = {
		doc: DocsPage;
		/** The reader's language; the page says so when it is not written in it. */
		locale: string;
	};
	const { doc, locale }: Props = $props();

	const sections = $derived(doc.headings.filter(({ level }) => level === 2));
	const audiences = {
		user: m.docs_audience_user,
		admin: m.docs_audience_admin,
		developer: m.docs_audience_developer,
	};
</script>

<div class="flex flex-col gap-3">
	<DocsSearch {locale} />
	<article lang={doc.locale === locale ? undefined : doc.locale}>
		<Heading level={1}>{doc.title}</Heading>
		<p class="text-sm text-muted" lang={locale}>
			{audiences[doc.audience]()}
		</p>
		{#if sections.length > 1}
			<nav aria-label={m.docs_on_this_page()} class="my-3" lang={locale}>
				<Details>
					{#snippet summary()}{m.docs_on_this_page()}{/snippet}
					<ul class="flex flex-col gap-1" lang={doc.locale}>
						{#each sections as section (section.id)}
							<li>
								<A
									href={`#${section.id}`}
									class="inline-flex min-h-6 items-center pointer-coarse:min-h-touch"
								>
									{section.text}
								</A>
							</li>
						{/each}
					</ul>
				</Details>
			</nav>
		{/if}
		<div class="doc"><HastNodes nodes={doc.nodes} /></div>
	</article>
</div>

<style>
	.doc {
		max-width: 48rem;
		line-height: 1.6;
		overflow-wrap: anywhere;
	}
	.doc :global(:is(p, ul, ol, pre, table, blockquote)) {
		margin-block: 0.6rem;
	}
	.doc :global(:is(h2, h3, h4)) {
		margin-block: 1.4rem 0.4rem;
		font-weight: 600;
		scroll-margin-top: 1rem;
	}
	.doc :global(h2) {
		font-size: 1.25rem;
	}
	.doc :global(h3) {
		font-size: 1.1rem;
	}
	.doc :global(ul) {
		list-style: disc;
		padding-inline-start: 1.4rem;
	}
	.doc :global(ol) {
		list-style: decimal;
		padding-inline-start: 1.6rem;
	}
	.doc :global(li) {
		margin-block: 0.2rem;
	}
	.doc :global(a) {
		color: light-dark(var(--color-primary-700), var(--color-primary-400));
		text-decoration: underline;
		text-underline-offset: 2px;
	}
	.doc :global(a:focus-visible) {
		outline: 2px solid var(--color-primary-600);
		outline-offset: 2px;
	}
	.doc :global(code) {
		font-family: var(--font-mono);
		font-size: 0.9em;
	}
	.doc :global(:not(pre) > code) {
		padding-inline: 0.25em;
		border-radius: 0.25rem;
		background: color-mix(in srgb, var(--color-fg) 8%, transparent);
	}
	.doc :global(pre) {
		padding: 0.6rem 0.8rem;
		border: 1px solid var(--color-border);
		border-radius: 0.25rem;
		white-space: pre-wrap;
	}
	.doc :global(table) {
		border-collapse: collapse;
	}
	.doc :global(:is(th, td)) {
		padding: 0.3rem 0.5rem;
		border: 1px solid var(--color-border);
		text-align: start;
		vertical-align: top;
	}
</style>
