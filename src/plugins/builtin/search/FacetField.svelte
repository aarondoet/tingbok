<!--
	One filter that a kind of results declares, as form fields named `facet.<key>`. `params` are the parameters
	of the request, whose values the fields show.
-->
<script lang="ts">
	import { Replaceable } from "@tingbok/plugin-sdk/client";
	import { Checkbox, Field, Input, Select } from "@tingbok/plugin-sdk/ui";
	import type { FacetDto } from "./actions.ts";
	import HandleField from "./HandleField.svelte";
	import { m } from "./i18n.gen.js";
	import { listOf } from "./page.ts";
	import { textOf } from "./text.ts";

	const { facet, params }: { facet: FacetDto; params: Record<string, string> } =
		$props();

	const name = $derived(`facet.${facet.key}`);
	const label = $derived(textOf(facet.label));
	const value = $derived(params[name] ?? "");
	const chosen = $derived(listOf(value));
	// A link may give both days of a range in one parameter.
	const days = $derived(value.split(",").map((day) => day.trim()));
</script>

{#if facet.type === "enum"}
	<Field {label} group>
		<div class="flex flex-wrap gap-x-3">
			{#each facet.options as option (option.value)}
				<Checkbox
					{name}
					value={option.value}
					checked={chosen.includes(option.value)}
				>
					{textOf(option.label)}
				</Checkbox>
			{/each}
		</div>
	</Field>
{:else if facet.type === "date"}
	<Field label={m.facet_from({ label })}>
		<Input
			name={`${name}.from`}
			value={params[`${name}.from`] || days[0]}
			pattern={"\\d{4}-\\d{2}-\\d{2}"}
			placeholder={m.date_placeholder()}
		/>
	</Field>
	<Field label={m.facet_to({ label })}>
		<Input
			name={`${name}.to`}
			value={params[`${name}.to`] || days[1]}
			pattern={"\\d{4}-\\d{2}-\\d{2}"}
			placeholder={m.date_placeholder()}
		/>
	</Field>
{:else if facet.type === "boolean"}
	<Field {label}>
		<Select {name} {value}>
			<option value="">{m.filter_any()}</option>
			<option value="true">{m.filter_yes()}</option>
			<option value="false">{m.filter_no()}</option>
		</Select>
	</Field>
{:else if facet.type === "handle"}
	<Field {label}>
		<Replaceable
			key="builtin:search/HandleField"
			component={HandleField}
			props={{ name, value }}
		/>
	</Field>
{:else}
	<Field {label}>
		<Input {name} {value} placeholder={m.tags_placeholder()} />
	</Field>
{/if}
