<!-- Renders the golden fixture's `cta` message with snippets for each tag (Message tests). -->
<script lang="ts">
	import Message from "../../../packages/plugin-sdk/src/i18n/Message.svelte";
	import { m } from "./generated/messages.js";

	const { locale, url = "/docs" }: { locale: string; url?: string } = $props();
</script>

<p>
	<Message message={m.cta} inputs={{ url }} {locale}>
		<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- the href comes from the message's options in this test -->
		{#snippet link({ children, options })}<a href={options.href}>
				{@render children()}
			</a>{/snippet}
		{#snippet b({ children })}<strong>{@render children()}</strong>{/snippet}
		{#snippet button({ children })}<button type="button">
				{@render children()}
			</button>{/snippet}
		{#snippet br()}<br />{/snippet}
	</Message>
</p>
