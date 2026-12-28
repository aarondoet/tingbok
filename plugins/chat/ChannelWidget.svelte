<!--
	The control that chooses the channel of a rule. A rule keeps a channel that was removed until somebody chooses
	another one, and it posts nothing until then.
-->
<script lang="ts">
	import type { SettingWidgetProps } from "@tingbok/plugin-sdk";
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { Field, Select } from "@tingbok/plugin-sdk/ui";
	import { onMount } from "svelte";
	import { m } from "./i18n.gen.js";

	const { value, label, hint, error, onchange }: SettingWidgetProps = $props();
	const actions = usePluginActions("tingbok:chat");

	let choices = $state.raw<{ id: string; name: string }[]>();
	onMount(async () => {
		choices = await actions.choices({}).catch(() => []);
	});
	const isMissing = $derived(
		value !== "" &&
			choices !== undefined &&
			!choices.some(({ id }) => id === value),
	);
</script>

<Field
	{label}
	hint={choices?.length === 0 ? m.rule_no_channel() : hint}
	{error}
>
	<Select {value} onchange={(event) => onchange(event.currentTarget.value)}>
		<option value="">{m.rule_channel_choose()}</option>
		{#each choices ?? [] as { id, name } (id)}
			<!-- Spread: Svelte would add a fallback for an empty value that never occurs. -->
			<option {...{ value: id }}>{name}</option>
		{/each}
		{#if isMissing}
			<option {...{ value }}>{m.rule_channel_missing()}</option>
		{/if}
	</Select>
</Field>
