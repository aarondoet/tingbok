<!--
	The `remind` field of a `todo` block in the visual editor. A relative reminder counts from the moment the
	protocol becomes a draft, which its text does not say: the field says it, and turns it into a fixed time.
-->
<script lang="ts">
	import type { FieldWidgetProps } from "@tingbok/plugin-sdk";
	import { Temporal } from "@tingbok/plugin-sdk/time";
	import { Button, Input } from "@tingbok/plugin-sdk/ui";
	import { explicitReminder } from "./block.ts";
	import { m } from "./i18n.gen.js";

	const {
		id,
		value,
		required,
		onchange,
		timeZone,
		draftedAt,
	}: FieldWidgetProps = $props();

	const hintId = $props.id();
	const text = $derived(
		value === undefined || value === null ? "" : String(value),
	);
	/** The fixed time the reminder stands for now. */
	const explicit = () =>
		explicitReminder(value, draftedAt ?? Temporal.Now.instant(), timeZone);
	const relative = $derived(explicit() !== undefined);
</script>

<div class="flex flex-wrap items-center gap-1">
	<Input
		{id}
		{required}
		value={text}
		class="w-44"
		aria-describedby={relative ? hintId : undefined}
		onchange={({ currentTarget: { value: typed } }) =>
			onchange(typed.trim() === "" ? undefined : typed)}
	/>
	{#if relative}
		<p id={hintId}>{m.remind_relative()}</p>
		<Button color="secondary" onclick={() => onchange(explicit())}>
			{m.remind_convert()}
		</Button>
	{/if}
</div>
