<!-- Test harness: a Combobox in a form, with its choice shown. -->
<script lang="ts">
	import Combobox from "../../../packages/plugin-sdk/src/ui/Combobox.svelte";
	import type {
		ComboboxOption,
		ComboboxSearch,
	} from "../../../packages/plugin-sdk/src/ui/combobox.ts";
	import Field from "../../../packages/plugin-sdk/src/ui/Field.svelte";

	type Props = {
		multiple?: boolean;
		options?: ComboboxOption[];
		search?: ComboboxSearch;
		selected?: ComboboxOption | ComboboxOption[];
		disabled?: boolean;
		error?: string;
		allowNew?: boolean;
	};
	let {
		multiple = false,
		options,
		search,
		selected = $bindable(),
		disabled,
		error,
		allowNew = false,
	}: Props = $props();
</script>

<form data-testid="form" onsubmit={(event) => event.preventDefault()}>
	<Field label="Person" {error} required>
		{#if multiple}
			<Combobox
				name="people"
				multiple
				{options}
				{search}
				searchDelay={0}
				{allowNew}
				{disabled}
				bind:selected={selected as ComboboxOption[]}
			/>
		{:else}
			<Combobox
				name="person"
				{options}
				{search}
				searchDelay={0}
				{allowNew}
				{disabled}
				bind:selected={selected as ComboboxOption | undefined}
			/>
		{/if}
	</Field>
	<button type="button">After</button>
</form>
<p data-testid="chosen">
	{[selected ?? []]
		.flat()
		.map((option) => option.value)
		.join(",")}
</p>
