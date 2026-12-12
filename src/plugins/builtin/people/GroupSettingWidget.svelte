<!--
	The control of a settings field with `widget: "people-group"` (a text field that holds a group id):
	the group picker, labelled like any other field. An empty choice stores an empty text.
-->
<script lang="ts">
	import type { SettingWidgetProps } from "@tingbok/plugin-sdk";
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { Field, type ComboboxOption } from "@tingbok/plugin-sdk/ui";
	import { onMount, untrack } from "svelte";
	import GroupPicker from "./GroupPicker.svelte";

	const { value, label, hint, error, onchange }: SettingWidgetProps = $props();
	const actions = usePluginActions("builtin:people");

	let selected = $state<ComboboxOption | undefined>();
	// The picker appears once the stored group's name is known (it takes its text from `selected` once),
	// and changes are reported only from then on.
	let ready = $state(false);

	onMount(async () => {
		const stored = untrack(() => value);
		if (stored) {
			const group = await actions.getGroup({ groupId: stored });
			if (group) selected = { value: group.groupId, label: group.displayName };
		}
		ready = true;
	});

	$effect(() => {
		const next = selected?.value ?? "";
		if (ready && next !== untrack(() => value)) onchange(next);
	});
</script>

<Field {label} {hint} {error}>
	{#if ready}
		<GroupPicker bind:selected />
	{/if}
</Field>
