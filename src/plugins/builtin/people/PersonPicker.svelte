<!--
	Chooses people (and, with `includeGroups`, people groups) by typing: a combobox over the registry.
	`selected` holds the chosen options; an option's value is `person:<id>` or `group:<id>`. Single
	choice by default, `multiple` for a list. Archived people are not offered. Needs JavaScript.
-->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { Combobox, type ComboboxOption } from "@tingbok/plugin-sdk/ui";
	import { pickerOptions } from "./picker.ts";
	import type { PersonSummary } from "./types.ts";

	type Props = {
		/** The chosen options. In single mode the list has at most one entry. */
		selected?: ComboboxOption[];
		multiple?: boolean;
		includeGroups?: boolean;
		kinds?: readonly PersonSummary["kind"][];
		/** Offers only the people of this people group. */
		groupId?: string;
		id?: string;
		/** The accessible name, when the picker is not inside a `Field`. */
		"aria-label"?: string;
		name?: string;
		disabled?: boolean;
	};
	let {
		selected = $bindable([]),
		multiple = false,
		includeGroups = false,
		kinds,
		groupId,
		...rest
	}: Props = $props();

	const actions = usePluginActions("builtin:people");
	const search = async (query: string) =>
		pickerOptions(
			await actions.pickPeople({
				query,
				includeGroups,
				...(kinds ? { kinds: [...kinds] } : {}),
				...(groupId ? { groupId } : {}),
			}),
		);
	let single = $state<ComboboxOption | undefined>(undefined);
	$effect(() => {
		if (!multiple) selected = single ? [single] : [];
	});
</script>

{#if multiple}
	<Combobox multiple bind:selected {search} {...rest} />
{:else}
	<Combobox bind:selected={single} {search} {...rest} />
{/if}
