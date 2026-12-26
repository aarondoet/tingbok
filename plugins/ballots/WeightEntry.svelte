<!-- The votes by weight, for a motion whose category counts them. -->
<script lang="ts">
	import { Field, Input } from "@tingbok/plugin-sdk/ui";
	import { m } from "./i18n.gen.js";
	import { optionLabel } from "./labels.ts";
	import { type Option, OPTIONS } from "./model.ts";

	let { typed = $bindable() }: { typed: Record<Option, string> } = $props();
</script>

<Field label={m.weights()} hint={m.weights_hint()} group>
	<div class="flex flex-wrap gap-3">
		{#each OPTIONS as option (option)}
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
		{/each}
	</div>
</Field>
