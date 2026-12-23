<!--
	One condition of a vote category in the category form: its kind, and the fields that kind reads. A share
	and a limit on abstentions take a fraction of a basis; a least number takes a count. Any kind can count
	vote weights instead of heads.
-->
<script lang="ts">
	import {
		Button,
		Checkbox,
		Field,
		Input,
		Select,
	} from "@tingbok/plugin-sdk/ui";
	import {
		CONDITION_KINDS,
		emptyCondition,
		type ConditionDraft,
		type ConditionKind,
	} from "./categories.ts";
	import { BASES } from "./category.ts";
	import { m } from "./i18n.gen.js";

	let {
		condition = $bindable(),
		number,
		onremove,
	}: {
		condition: ConditionDraft;
		number: number;
		/** Removes the condition; absent while it is the only one. */
		onremove?: () => void;
	} = $props();

	/** Another kind starts from its own defaults, keeping only the choice of weights. */
	function changeKind(kind: ConditionKind) {
		condition = { ...emptyCondition(kind), weighted: condition.weighted };
	}

	const basisLabel = {
		cast: m.basis_cast,
		present: m.basis_present,
		members: m.basis_members,
	};
	const kindLabel = {
		share: m.condition_kind_share,
		count: m.condition_kind_count,
		abstentions: m.condition_kind_abstentions,
	};
</script>

<fieldset class="space-y-2 rounded border border-border p-2">
	<legend class="text-sm font-medium">{m.condition_entry({ number })}</legend>
	<Field label={m.condition_kind()}>
		<Select bind:value={() => condition.kind, changeKind}>
			<!-- v8 ignore start -- generated fallbacks of interpolated names and values: the kinds are fixed -->
			{#each CONDITION_KINDS as kind (kind)}
				<option value={kind}>{kindLabel[kind]()}</option>
			{/each}
			<!-- v8 ignore stop -->
		</Select>
	</Field>
	{#if condition.kind === "count"}
		<Field label={m.condition_min()}>
			<Input
				bind:value={() => condition.min, (next) => (condition.min = next)}
				inputmode="numeric"
				class="w-20"
			/>
		</Field>
	{:else}
		<div class="flex flex-wrap items-end gap-2">
			<Field
				label={condition.kind === "share" ? m.threshold_num() : m.limit_num()}
			>
				<Input
					bind:value={() => condition.num, (next) => (condition.num = next)}
					inputmode="numeric"
					class="w-20"
				/>
			</Field>
			<Field
				label={condition.kind === "share" ? m.threshold_den() : m.limit_den()}
			>
				<Input
					bind:value={() => condition.den, (next) => (condition.den = next)}
					inputmode="numeric"
					class="w-20"
				/>
			</Field>
			<Field
				label={condition.kind === "share" ? m.basis_label() : m.limit_of()}
			>
				<Select
					bind:value={() => condition.basis, (next) => (condition.basis = next)}
				>
					<!-- v8 ignore start -- generated fallbacks of interpolated names and values: the bases are fixed -->
					{#each BASES as basis (basis)}
						<option value={basis}>{basisLabel[basis]()}</option>
					{/each}
					<!-- v8 ignore stop -->
				</Select>
			</Field>
			{#if condition.kind === "share"}
				<Field label={m.abstentions_label()}>
					<Select
						bind:value={
							() => condition.abstentions,
							(next) => (condition.abstentions = next)
						}
					>
						<option value="ignore">{m.abstentions_ignore()}</option>
						<option value="against">{m.abstentions_against()}</option>
					</Select>
				</Field>
			{/if}
		</div>
		<Checkbox
			bind:checked={() => condition.strict, (next) => (condition.strict = next)}
		>
			{condition.kind === "share" ? m.threshold_strict() : m.limit_strict()}
		</Checkbox>
	{/if}
	<div>
		<Checkbox
			bind:checked={
				() => condition.weighted, (next) => (condition.weighted = next)
			}
		>
			{m.condition_weighted()}
		</Checkbox>
	</div>
	{#if onremove}
		<Button type="button" color="secondary" onclick={onremove}>
			{m.condition_remove({ number })}
		</Button>
	{/if}
</fieldset>
