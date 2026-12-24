<!--
	The rules of one kind of data. Saving rules that purge something first asks the server what is due today and
	shows it in the confirmation; saving no rule, or only "keep", needs none.
-->
<script lang="ts">
	import {
		Alert,
		Button,
		ConfirmDialog,
		type ConfirmationSnippet,
		Field,
		Heading,
		Input,
		P,
		requestConfirmation,
		Select,
		toast,
	} from "@tingbok/plugin-sdk/ui";
	import { untrack } from "svelte";
	import { errorText } from "./errors.ts";
	import { m } from "./i18n.gen.js";
	import { type Policy, POLICY_STATUSES, PEOPLE, PROTOCOLS } from "./types.ts";
	import type { DatasetEntry, RetentionActions } from "./view.ts";

	type Props = {
		actions: RetentionActions;
		dataset: DatasetEntry;
		types: readonly { id: string; name: string }[];
		graceDays: number;
		onsaved: () => Promise<void>;
	};
	const { actions, dataset, types, graceDays, onsaved }: Props = $props();
	const uid = $props.id();

	type Row = {
		id: number;
		typeId: string;
		status: Policy["status"];
		effect: "purge" | "keep";
		days: string | number | null;
	};
	let nextId = 0;
	const rowOf = ({ typeId, status, days }: Policy): Row => ({
		id: nextId++,
		typeId,
		status,
		effect: days === null ? "keep" : "purge",
		days,
	});
	// The form starts from the stored rules; a later load does not overwrite what is being typed.
	let rows = $state<Row[]>(untrack(() => dataset.policies.map(rowOf)));
	let error = $state<string | undefined>();
	let saving = $state(false);

	type Preview = { due: number; samples: string[] };

	const statusText = {
		planned: m.status_planned,
		"in-progress": m.status_in_progress,
		draft: m.status_draft,
		published: m.status_published,
	};
	const hints: Record<string, () => string> = {
		[PROTOCOLS]: m.rules_hint_protocols,
		"core/users": m.rules_hint_users,
		"core/stored-files": m.rules_hint_files,
		[PEOPLE]: m.rules_hint_people,
	};
	/** A dataset without types and statuses has room for one rule. */
	const canAdd = $derived(
		dataset.byType || dataset.byStatus || rows.length === 0,
	);

	function add() {
		rows.push(
			rowOf({
				typeId: "",
				status: dataset.byStatus ? POLICY_STATUSES[0] : "",
				days: 365,
			}),
		);
	}

	async function save(event: SubmitEvent) {
		event.preventDefault();
		error = undefined;
		saving = true;
		const input = {
			dataset: dataset.key,
			policies: rows.map(({ typeId, status, effect, days }) => ({
				typeId,
				status,
				// Only a rule for a meeting type can keep; the general one always has an age.
				days: typeId !== "" && effect === "keep" ? null : Number(days),
			})),
		};
		try {
			if (input.policies.some(({ days }) => days !== null)) {
				const { refused, due, samples } = await actions.preview(input);
				if (refused !== undefined) {
					error = errorText(refused);
					return;
				}
				if (!(await requestConfirmation(confirmRules, { due, samples })))
					return;
			}
			const { refused } = await actions.savePolicies(input);
			if (refused !== undefined) {
				error = errorText(refused);
				return;
			}
			toast(m.rules_saved(), "success");
			await onsaved();
		} catch {
			error = errorText();
		} finally {
			saving = false;
		}
	}
</script>

{#snippet confirmRules({
	confirm,
	abort,
	data,
}: Parameters<ConfirmationSnippet<Preview>>[0])}
	<ConfirmDialog
		title={m.rules_confirm_title({ name: dataset.label })}
		confirmLabel={m.rules_confirm()}
		danger
		onconfirm={confirm}
		onabort={abort}
	>
		{#if data.due === 0}
			<p>{m.rules_confirm_none()}</p>
		{:else}
			<p>{m.rules_confirm_due({ count: data.due })}</p>
			<p>{m.rules_confirm_samples({ names: data.samples })}</p>
		{/if}
		<p>{m.rules_confirm_consequence({ days: graceDays })}</p>
	</ConfirmDialog>
{/snippet}

<section class="my-3 flex flex-col gap-2" aria-labelledby={`${uid}-title`}>
	<Heading level={3} id={`${uid}-title`}>{dataset.label}</Heading>
	<P class="max-w-prose">
		{dataset.effect === "forget"
			? m.rules_effect_forget()
			: m.rules_effect_delete()}
		{hints[dataset.key]?.()}
	</P>
	{#if dataset.marked > 0}
		<P>{m.rules_marked({ count: dataset.marked })}</P>
	{/if}
	{#if error}<Alert kind="danger" role="alert">{error}</Alert>{/if}
	<form class="flex flex-col gap-2" onsubmit={save}>
		{#each rows as row, index (row.id)}
			<div
				class="flex flex-wrap items-end gap-2"
				role="group"
				aria-label={m.rule_label({ number: index + 1 })}
			>
				{#if dataset.byStatus}
					<Field label={m.rule_status()}>
						<Select bind:value={row.status}>
							<!-- v8 ignore start -- the fallback and update check the compiler adds to each option: the statuses are a constant -->
							{#each POLICY_STATUSES as status (status)}
								<option value={status}>{statusText[status]()}</option>
							{/each}
							<!-- v8 ignore stop -->
						</Select>
					</Field>
				{/if}
				{#if dataset.byType}
					<Field label={m.rule_type()}>
						<Select bind:value={row.typeId}>
							<option value="">{m.rule_type_all()}</option>
							<!-- v8 ignore start -- the fallback and update check the compiler adds to each option: the types come typed from the server -->
							{#each types as type (type.id)}
								<option value={type.id}>{type.name}</option>
							{/each}
							{#if row.typeId !== "" && !types.some((type) => type.id === row.typeId)}
								<option value={row.typeId}>
									{m.rule_type_gone({ id: row.typeId })}
								</option>
							{/if}
							<!-- v8 ignore stop -->
						</Select>
					</Field>
				{/if}
				{#if row.typeId !== ""}
					<Field label={m.rule_effect()}>
						<Select bind:value={row.effect}>
							<option value="purge">{m.rule_effect_purge()}</option>
							<option value="keep">{m.rule_effect_keep()}</option>
						</Select>
					</Field>
				{/if}
				{#if row.typeId === "" || row.effect === "purge"}
					<Field label={m.rule_days()} required>
						<Input
							type="number"
							min="1"
							max="36500"
							step="1"
							bind:value={row.days}
						/>
					</Field>
				{/if}
				<Button
					type="button"
					color="secondary"
					onclick={() => (rows = rows.filter(({ id }) => id !== row.id))}
				>
					{m.rule_remove({ number: index + 1 })}
				</Button>
			</div>
		{:else}
			<P>{m.rules_none()}</P>
		{/each}
		<div class="flex flex-wrap gap-2">
			{#if canAdd}
				<Button type="button" color="secondary" onclick={add}>
					{m.rule_add()}
				</Button>
			{/if}
			<Button type="submit" disabled={saving}>{m.rules_save()}</Button>
		</div>
	</form>
</section>
