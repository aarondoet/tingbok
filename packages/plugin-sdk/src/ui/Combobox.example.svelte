<!-- Gallery: a single choice, a multiple choice, and one that loads its options. -->
<script lang="ts">
	import type { ComboboxOption } from "./combobox.ts";
	import Combobox from "./Combobox.svelte";
	import Field from "./Field.svelte";

	const people: ComboboxOption[] = [
		{ value: "ada", label: "Ada Lovelace" },
		{ value: "alan", label: "Alan Turing" },
		{ value: "grace", label: "Grace Hopper" },
		{ value: "kurt", label: "Kurt Gödel", disabled: true },
	];
	let chair = $state<ComboboxOption | undefined>(people[0]);
	let present = $state<ComboboxOption[]>([people[1]!]);

	function search(query: string): Promise<ComboboxOption[]> {
		const needle = query.toLowerCase();
		return Promise.resolve(
			people.filter((person) => person.label.toLowerCase().includes(needle)),
		);
	}
</script>

<div class="grid max-w-sm gap-2">
	<Field label="Chair">
		<Combobox name="chair" options={people} bind:selected={chair} />
	</Field>
	<Field label="Present" hint="Type to filter.">
		<Combobox
			name="present[]"
			multiple
			options={people}
			bind:selected={present}
		/>
	</Field>
	<Field label="Assignee">
		<Combobox name="assignee" {search} placeholder="Search people" />
	</Field>
</div>
