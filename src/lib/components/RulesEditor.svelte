<!--
	The rules of a meeting type, one row each: whether it is enabled, when it runs, its offset in minutes, its
	action, and a checkbox that removes it when the form is saved. The rows are form fields named
	`${name}[i].enabled`, `${name}[i].kind`, …, so the form posts them without JavaScript, as rendered. With
	JavaScript, a rule can be added; removing is a checkbox everywhere, so it works without it too.
-->
<script lang="ts">
	import { onMount } from "svelte";
	import {
		Button,
		Checkbox,
		Field,
		Input,
		P,
		Select,
	} from "@tingbok/plugin-sdk/ui";
	import { m } from "#lib/i18n/generated/messages.js";
	import type { RuleRowData } from "#lib/rules/form.ts";
	import type { FieldNamer } from "#lib/remote/field-names.ts";
	import RuleActionConfig from "#lib/components/RuleActionConfig.svelte";
	import type { PluginRuleActionView } from "#lib/server/rules/actions-view.ts";

	type Option = { value: string; label: string };
	type Row = RuleRowData & { key: number };
	type RuleField = "kind" | "minutes" | "action";

	type Props = {
		/** The field names' prefix: `rules`. */
		name: string;
		/** The section's legend. */
		legend: string;
		rows: RuleRowData[];
		/** The when-it-runs options. */
		kinds: Option[];
		/** The action options. */
		actions: Option[];
		/** The plugin actions the editor configures, by action id. */
		pluginActions?: Record<string, PluginRuleActionView>;
		/** The protocols of the type a rule's preview can use. */
		protocols?: { id: string; slug: string }[];
		/** The validation problems of the whole list, from the form. */
		error?: string[];
		/** The validation problems of one row's field, from the form (`rules[index].field`). */
		rowErrors?: (index: number, field: RuleField) => string[] | undefined;
		/** Names a field for the form (see `FieldNamer`); the path by default. */
		named?: FieldNamer;
	};
	let {
		name,
		legend,
		rows: initial,
		kinds,
		actions,
		error,
		rowErrors = () => undefined,
		named = (path: string) => path,
		pluginActions = {},
		protocols = [],
	}: Props = $props();

	/** The props of a plugin action's settings: the owning plugin, its label, its fields and their texts. */
	function settingsOf(view: PluginRuleActionView) {
		return {
			plugin: view.plugin,
			label: view.label,
			fields: view.fields,
			texts: view.texts,
		};
	}

	let nextKey = 0;
	// The rows start from the given rules; after that the editor owns them.
	// svelte-ignore state_referenced_locally
	let rows: Row[] = $state(
		initial.map((rule) => ({ ...rule, key: nextKey++ })),
	);

	// The button that adds a rule needs JavaScript; without it the rows are the fields as rendered.
	let mounted = $state(false);
	onMount(() => {
		mounted = true;
	});

	function add() {
		rows.push({
			id: "",
			enabled: true,
			kind: kinds[0]!.value as RuleRowData["kind"],
			minutes: 0,
			action: actions[0]!.value,
			config: {},
			key: nextKey++,
		});
	}
</script>

<fieldset class="grid gap-1.5 rounded border border-control p-1.5">
	<legend class="px-0.5 text-sm font-medium text-fg">{legend}</legend>
	{#each error ?? [] as message, index (index)}
		<P role="alert">{message}</P>
	{/each}
	{#each rows as row, index (row.key)}
		<div class="grid gap-1 rounded bg-fg/5 p-1" data-row>
			<input
				type="hidden"
				name={named(`${name}[${index}].id`)}
				value={row.id}
			/>
			<Checkbox
				name={named(`${name}[${index}].enabled`)}
				value="on"
				checked={row.enabled}
			>
				{m.meeting_type_rule_enabled()}
			</Checkbox>
			<Field
				label={m.meeting_type_rule_kind()}
				error={rowErrors(index, "kind")}
				required
			>
				<Select name={named(`${name}[${index}].kind`)} bind:value={row.kind}>
					{#each kinds as kind (kind.value)}
						<option {...{ value: kind.value }}>{kind.label}</option>
					{/each}
				</Select>
			</Field>
			<Field
				label={m.meeting_type_rule_offset()}
				hint={m.meeting_type_rule_offset_hint()}
				error={rowErrors(index, "minutes")}
			>
				<Input
					name={named(`${name}[${index}].minutes`)}
					inputmode="numeric"
					value={String(row.minutes)}
				/>
			</Field>
			<Field
				label={m.meeting_type_rule_action()}
				error={rowErrors(index, "action")}
				required
			>
				<Select
					name={named(`${name}[${index}].action`)}
					bind:value={row.action}
				>
					{#each actions as action (action.value)}
						<option {...{ value: action.value }}>{action.label}</option>
					{/each}
				</Select>
			</Field>
			{#if pluginActions[row.action]}
				<RuleActionConfig
					field={named(`${name}[${index}].config`)}
					{...settingsOf(pluginActions[row.action]!)}
					{protocols}
					bind:config={row.config}
				/>
			{/if}
			<Checkbox name={named(`${name}[${index}].remove`)} value="on">
				{m.meeting_type_rule_remove()}
			</Checkbox>
		</div>
	{:else}
		<P class="text-sm text-muted">{m.meeting_type_rules_empty()}</P>
	{/each}
	{#if mounted}
		<div>
			<Button type="button" onclick={add}>{m.meeting_type_rules_add()}</Button>
		</div>
	{/if}
</fieldset>
