<!--
	A protocol's "Search engines" choice (§10.9): like the meeting type, allow indexing, or hide. It shows
	the effective state and where it comes from, with an icon and text, and says when the type has no
	anonymous reading (the choice then has no effect). A remote form, so it works without JavaScript, and
	it can be used after publishing.
-->
<script lang="ts">
	import {
		Alert,
		Button,
		Field,
		Heading,
		P,
		Radio,
	} from "@tingbok/plugin-sdk/ui";
	import { m } from "#lib/i18n/generated/messages.js";
	import { setIndexing } from "#lib/remote/seo.remote.ts";
	import { namerOf } from "#lib/remote/field-names.ts";
	import { INDEXING_CHOICES } from "#lib/remote/seo.schema.ts";

	type Props = {
		protocolId: string;
		/** The protocol's own choice. */
		own: "inherit" | "index" | "noindex";
		/** The effective state and where it comes from. */
		effective: "index" | "noindex";
		source: "instance" | "type" | "protocol" | "plugin";
		/** The meeting type allows anonymous reading. */
		anonymousRead: boolean;
		saved?: boolean;
	};
	const {
		protocolId,
		own,
		effective,
		source,
		anonymousRead,
		saved = false,
	}: Props = $props();

	const { fields } = setIndexing;
	const named = namerOf("indexing", fields.indexing);
	// svelte-ignore state_referenced_locally
	let choice = $state(own);

	const label = {
		inherit: m.seo_indexing_inherit,
		index: m.seo_indexing_index,
		noindex: m.seo_indexing_noindex,
	};
	const sourceText = {
		instance: m.seo_source_instance,
		type: m.seo_source_type,
		protocol: m.seo_source_protocol,
		plugin: m.seo_source_plugin,
	};
</script>

<section
	id="search-engines"
	aria-labelledby="search-engines-heading"
	class="my-2 grid max-w-prose gap-2"
>
	<Heading level={2} id="search-engines-heading">{m.seo_form_title()}</Heading>
	{#if saved}
		<Alert role="status">{m.seo_form_saved()}</Alert>
	{/if}
	<P>
		<span aria-hidden="true">{effective === "index" ? "✓" : "⊘"}</span>
		{m.seo_effective({
			state:
				effective === "index" ? m.seo_state_index() : m.seo_state_noindex(),
			source: sourceText[source](),
		})}
	</P>
	{#if !anonymousRead}
		<P class="text-sm text-muted">{m.seo_no_anonymous_read()}</P>
	{/if}
	<form {...setIndexing} class="grid gap-2" novalidate>
		<input {...fields.protocolId.as("hidden", protocolId)} />
		<Field label={m.seo_form_title()} group>
			{#each INDEXING_CHOICES as value (value)}
				<Radio name={named("indexing")} {value} bind:group={choice}>
					{label[value]()}
				</Radio>
			{/each}
		</Field>
		<div>
			<Button type="submit">{m.seo_form_save()}</Button>
		</div>
	</form>
</section>
