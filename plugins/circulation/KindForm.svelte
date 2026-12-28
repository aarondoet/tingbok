<!-- The fields of one kind of resolutions. It sits inside the form of the meeting type, so it has no form of its own. -->
<script lang="ts">
	import { Checkbox, Field, Input, Select } from "@tingbok/plugin-sdk/ui";
	import { m } from "./i18n.gen.js";
	import type { KindTerms } from "./terms.ts";
	import { DAYS_MAX, NAME_MAX } from "./types.ts";

	type Choice = { id: string; name: string };
	type Props = {
		kind: KindTerms;
		groups: readonly Choice[];
		categories: readonly (Choice & { weighted: boolean })[];
		types: readonly Choice[];
	};
	const { kind, groups, categories, types }: Props = $props();

	// The form is made anew for each kind, so it starts from what it is given.
	// svelte-ignore state_referenced_locally
	const form = $state({ ...kind });
	/** What stands in the fields now. */
	export const entered = (): KindTerms => $state.snapshot(form);

	const isSecret = $derived(form.mode === "secret");
</script>

{#snippet choices(all: readonly Choice[])}
	{#each all as { id, name } (id)}
		<!-- Spread: Svelte would add a fallback for an empty value that never occurs. -->
		<option {...{ value: id }}>{name}</option>
	{/each}
{/snippet}

<Field label={m.kind_name()} hint={m.kind_name_hint()} required>
	<Input bind:value={form.name} maxlength={NAME_MAX} />
</Field>
<Field label={m.kind_group()} hint={m.kind_group_hint()} required>
	<Select bind:value={form.groupId}>{@render choices(groups)}</Select>
</Field>
<Field label={m.kind_category()} hint={m.kind_category_hint()} required>
	<Select bind:value={form.category}>{@render choices(categories)}</Select>
</Field>
<Checkbox bind:checked={form.unanimous}>{m.kind_unanimous()}</Checkbox>
<Field
	label={m.kind_participation()}
	hint={m.kind_participation_hint()}
	required
>
	<Input type="number" min={0} max={100} bind:value={form.participation} />
</Field>
<!-- No radios: they need a name, and the form of the meeting type refuses fields that it does not know. -->
<Field label={m.kind_mode()} required>
	<Select bind:value={form.mode}>
		<option value="named">{m.kind_mode_named()}</option>
		<option value="secret">{m.kind_mode_secret()}</option>
	</Select>
</Field>
{#if !isSecret}
	<Checkbox bind:checked={form.changeable}>{m.kind_changeable()}</Checkbox>
	<Checkbox bind:checked={form.names}>{m.kind_names()}</Checkbox>
{/if}
<Field group label={m.kind_access()} hint={m.kind_links_hint()}>
	<Checkbox bind:checked={form.links}>{m.kind_links()}</Checkbox>
</Field>
<Field label={m.kind_days()} required>
	<Input type="number" min={1} max={DAYS_MAX} bind:value={form.days} />
</Field>
<Field label={m.kind_remind()} hint={m.kind_remind_hint()} required>
	<Input type="number" min={0} max={DAYS_MAX} bind:value={form.remindDays} />
</Field>
<Field label={m.kind_record()} hint={m.kind_record_hint()} required>
	<Select bind:value={form.recordTypeId}>{@render choices(types)}</Select>
</Field>
<Field label={m.kind_heading()} hint={m.kind_heading_hint()} required>
	<Input bind:value={form.heading} maxlength={NAME_MAX} />
</Field>
