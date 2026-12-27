<!--
	One recipient of the settings: an address or a handle that is typed, or the recipients another plugin finds, which
	are chosen by name, with the text they need. The choice of the kind shows only when some plugin adds one.
-->
<script lang="ts" module>
	/** The recipients of another plugin, as the forms offer them. */
	export type RecipientChoice = {
		key: string;
		label: string;
		/** The label of the text they need, when they need one. */
		valueLabel?: string;
	};
</script>

<script lang="ts">
	import { Field, Input, Select } from "@tingbok/plugin-sdk/ui";
	import { m } from "./i18n.gen.js";
	import { targetOfType, typeOfTarget } from "./recipients.ts";
	import { MAX_TARGET } from "./types.ts";

	type Props = {
		value: string;
		types: RecipientChoice[];
		label: string;
		/** The label of the choice of the kind. */
		kindLabel: string;
		hint?: string;
		error?: string;
		onchange: (value: string) => void;
	};
	const { value, types, label, kindLabel, hint, error, onchange }: Props =
		$props();

	// The recipients of a plugin that is off are shown as they are stored, so nothing is lost.
	const named = $derived(typeOfTarget(value));
	const type = $derived(types.find(({ key }) => key === named?.key));
</script>

{#if types.length > 0}
	<Field label={kindLabel}>
		<Select
			value={type?.key ?? ""}
			onchange={(event) => onchange(event.currentTarget.value)}
		>
			<option value="">{m.recipient_kind_typed()}</option>
			{#each types as choice (choice.key)}
				<!-- The value is spread: a plain `value={…}` makes Svelte add a fallback for a missing value, which can never be taken. -->
				<option {...{ value: choice.key }}>{choice.label}</option>
			{/each}
		</Select>
	</Field>
{/if}
{#if type === undefined}
	<Field {label} {hint} {error}>
		<Input
			{value}
			maxlength={MAX_TARGET}
			oninput={(event) => onchange(event.currentTarget.value)}
		/>
	</Field>
{:else if type.valueLabel !== undefined}
	<Field label={type.valueLabel} {error}>
		<Input
			value={named!.value}
			maxlength={MAX_TARGET - type.key.length - 1}
			oninput={(event) =>
				onchange(targetOfType(type.key, event.currentTarget.value))}
		/>
	</Field>
{/if}
