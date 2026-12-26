<!--
	Counts votes in the room: a large button for each option adds one, the field beside it takes a number. While one
	of the large buttons has the focus, the keys 1, 2 and 3 add a vote, and Backspace takes the last one back.
-->
<script lang="ts">
	import { Button, Field, Input } from "@tingbok/plugin-sdk/ui";
	import { m } from "./i18n.gen.js";
	import { optionLabel } from "./labels.ts";
	import { type Option, OPTIONS } from "./model.ts";

	type Props = {
		/** What the group of fields counts. */
		label: string;
		typed: Record<Option, string>;
	};
	let { label, typed = $bindable() }: Props = $props();

	/** The votes added with the buttons, the last one at the end. */
	let added = $state<Option[]>([]);

	function change(option: Option, by: 1 | -1) {
		const next = (Number(typed[option]) || 0) + by;
		typed = { ...typed, [option]: String(Math.max(0, next)) };
	}
	function add(option: Option) {
		added.push(option);
		change(option, 1);
	}
	function undo() {
		const last = added.pop();
		if (last !== undefined) change(last, -1);
	}

	function onkeydown(event: KeyboardEvent) {
		if (event.ctrlKey || event.altKey || event.metaKey) return;
		const option = OPTIONS[Number(event.key) - 1];
		if (option !== undefined) add(option);
		else if (event.key === "Backspace") undo();
		else return;
		event.preventDefault();
	}
</script>

<Field {label} hint={m.count_keys()} group>
	<div class="flex flex-wrap items-end gap-3">
		{#each OPTIONS as option (option)}
			<div class="space-y-1">
				<Button
					type="button"
					class="min-h-20 min-w-28 text-lg"
					{onkeydown}
					onclick={() => add(option)}
				>
					{m.add_one({ option: optionLabel(option) })}
				</Button>
				<Field label={optionLabel(option)}>
					<Input
						bind:value={
							() => typed[option],
							(value) => (typed = { ...typed, [option]: value })
						}
						inputmode="numeric"
						autocomplete="off"
						class="w-28"
					/>
				</Field>
			</div>
		{/each}
		<Button
			type="button"
			color="secondary"
			disabled={added.length === 0}
			onclick={undo}
		>
			{m.undo()}
		</Button>
	</div>
</Field>
