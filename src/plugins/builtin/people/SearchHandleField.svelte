<!--
	The search page's filter for people and groups, as a picker instead of a text of handles. It sends the
	handles under the field's name. The text field (`Original`) stays without JavaScript, and for a reader who may
	not look people up.
-->
<script lang="ts">
	import type { Component } from "svelte";
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { Combobox, type ComboboxOption } from "@tingbok/plugin-sdk/ui";
	import { handleOptions } from "./picker.ts";

	type FieldProps = { name: string; value: string };
	const {
		name,
		value,
		Original,
	}: FieldProps & { Original: Component<FieldProps> } = $props();

	const actions = usePluginActions("builtin:people");
	const search = async (query: string): Promise<ComboboxOption[]> =>
		handleOptions(
			await actions.pickPeople({
				query,
				includeGroups: true,
				// An old todo may belong to somebody who has left.
				includeArchived: true,
			}),
		);

	/** The options of the handles in `value`; one that nobody has any more keeps its handle as its name. */
	async function optionsOf(handles: string[]): Promise<ComboboxOption[]> {
		// Without handles one search tells whether the reader may look people up at all.
		if (handles.length === 0) await search("");
		return Promise.all(
			handles.map(
				async (handle) =>
					(await search(handle)).find((option) => option.value === handle) ?? {
						value: handle,
						label: `@${handle}`,
					},
			),
		);
	}

	/** The chosen options, once they are known; the text field stays until then. */
	let selected = $state<ComboboxOption[]>();
	$effect(() => {
		const handles = value
			.split(",")
			.map((part) => part.trim().replace(/^@/, "").toLowerCase())
			.filter((part) => part !== "");
		let current = true;
		optionsOf([...new Set(handles)]).then(
			(options) => {
				if (current) selected = options;
			},
			() => undefined,
		);
		return () => {
			current = false;
		};
	});
</script>

{#if selected === undefined}
	<Original {name} {value} />
{:else}
	<Combobox multiple bind:selected {search} {name} />
{/if}
