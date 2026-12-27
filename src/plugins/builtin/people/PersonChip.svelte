<!--
	A person as a chip: the display name (a placeholder for a forgotten person) with their kind and, for
	an archived or forgotten person, a status badge. Never shows an email or a note.
-->
<script lang="ts">
	import { Badge } from "@tingbok/plugin-sdk/ui";
	import { m } from "./i18n.gen.js";
	import type { PersonBadgeView, PersonSummary } from "./types.ts";

	const {
		person,
		badges = [],
	}: {
		person: Pick<
			PersonSummary,
			"displayName" | "kind" | "archived" | "forgotten"
		>;
		/** What other plugins say about the person. */
		badges?: readonly PersonBadgeView[];
	} = $props();
	const kinds = {
		member: m.kind_member,
		guest: m.kind_guest,
		contact: m.kind_contact,
	} as const;
</script>

<span class="inline-flex flex-wrap items-center gap-1">
	<span>{person.forgotten ? m.forgotten_name() : person.displayName}</span>
	<Badge color="neutral">{kinds[person.kind]()}</Badge>
	{#if person.forgotten}
		<Badge color="warning">{m.status_forgotten()}</Badge>
	{:else if person.archived}
		<Badge color="warning">{m.status_archived()}</Badge>
	{/if}
	{#each badges as { label, text }, index (index)}
		<Badge color="neutral">
			{text === undefined ? label : m.badge_with_text({ label, text })}
		</Badge>
	{/each}
</span>
