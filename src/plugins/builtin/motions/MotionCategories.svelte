<!--
	The vote categories of the instance, on the plugin admin page: each with its conditions, which must all
	hold, its quorum and whether the chair's casting vote decides a tie. A category that is a meeting type's
	default cannot be removed. Needs JavaScript.
-->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import {
		Alert,
		Button,
		Checkbox,
		ConfirmDialog,
		Field,
		Heading,
		Input,
		P,
		Select,
	} from "@tingbok/plugin-sdk/ui";
	import { onMount } from "svelte";
	import {
		categoriesOf,
		type CategoryDraft,
		draftOf,
		emptyCondition,
		emptyDraft,
	} from "./categories.ts";
	import ConditionFields from "./ConditionFields.svelte";
	import { m } from "./i18n.gen.js";

	const actions = usePluginActions("builtin:motions");

	let drafts = $state<CategoryDraft[] | undefined>();
	let failed = $state(false);
	let busy = $state(false);
	let saved = $state(false);
	let saveFailed = $state(false);
	let invalid = $state.raw<number[]>([]);
	let inUse = $state.raw<{ key: string; types: string[] }[]>([]);
	let removing = $state<number | undefined>();

	async function load() {
		try {
			const found = await actions.categories({});
			drafts = found.categories.map(draftOf);
		} catch {
			failed = true;
		}
	}
	onMount(load);

	function remove() {
		drafts!.splice(removing!, 1);
		removing = undefined;
		saved = false;
	}

	async function save(event: SubmitEvent) {
		event.preventDefault();
		saved = false;
		saveFailed = false;
		inUse = [];
		const result = categoriesOf($state.snapshot(drafts!));
		if ("invalid" in result) {
			invalid = result.invalid;
			return;
		}
		invalid = [];
		busy = true;
		try {
			const found = await actions.saveCategories(result);
			inUse = found.inUse;
			// A refused removal brings the stored list back.
			if (found.inUse.length === 0) saved = true;
			else await load();
		} catch {
			saveFailed = true;
		} finally {
			busy = false;
		}
	}
</script>

<section class="max-w-prose space-y-3" aria-labelledby="motion-categories">
	<Heading level={3} id="motion-categories">{m.categories_title()}</Heading>
	{#if failed}
		<Alert kind="danger">{m.failed()}</Alert>
	{:else if drafts === undefined}
		<P role="status">{m.loading()}</P>
	{:else}
		<form class="space-y-3" novalidate onsubmit={save}>
			{#each drafts as draft, index (index)}
				{const number = $derived(index + 1)}
				<fieldset class="space-y-2 rounded border border-border p-2">
					<legend class="text-sm font-medium">
						{m.category_entry({ number })}
					</legend>
					{#if invalid.includes(number)}
						<Alert kind="danger">{m.category_invalid()}</Alert>
					{/if}
					<div class="flex flex-wrap items-end gap-2">
						<Field label={m.category_label()}>
							<Input bind:value={draft.label} />
						</Field>
						<Field label={m.category_key()} hint={m.category_key_hint()}>
							<Input bind:value={draft.key} />
						</Field>
					</div>
					<P class="text-sm">{m.conditions_hint()}</P>
					{#each draft.conditions, place (place)}
						<ConditionFields
							bind:condition={draft.conditions[place]!}
							number={place + 1}
							onremove={draft.conditions.length > 1
								? () => draft.conditions.splice(place, 1)
								: undefined}
						/>
					{/each}
					<div>
						<Button
							type="button"
							color="secondary"
							onclick={() => draft.conditions.push(emptyCondition())}
						>
							{m.condition_add({ number })}
						</Button>
					</div>
					<Field label={m.quorum_label()}>
						<Select bind:value={draft.quorum}>
							<option value="none">{m.quorum_none()}</option>
							<option value="own">{m.quorum_own()}</option>
							<option value="meeting">{m.quorum_meeting()}</option>
						</Select>
					</Field>
					{#if draft.quorum === "own"}
						<div class="flex flex-wrap items-end gap-2">
							<Field label={m.quorum_min()} hint={m.quorum_hint()}>
								<Input
									bind:value={draft.quorumMin}
									inputmode="numeric"
									class="w-20"
								/>
							</Field>
							<Field label={m.quorum_num()}>
								<Input
									bind:value={draft.quorumNum}
									inputmode="numeric"
									class="w-20"
								/>
							</Field>
							<Field label={m.quorum_den()}>
								<Input
									bind:value={draft.quorumDen}
									inputmode="numeric"
									class="w-20"
								/>
							</Field>
						</div>
						<div class="flex flex-col gap-1">
							<Checkbox bind:checked={draft.quorumStrict}>
								{m.quorum_strict()}
							</Checkbox>
							<Checkbox bind:checked={draft.quorumWeighted}>
								{m.quorum_weighted()}
							</Checkbox>
						</div>
					{/if}
					{#if draft.quorum !== "none"}
						<div>
							<Checkbox bind:checked={draft.presumed}>
								{m.quorum_presumed()}
							</Checkbox>
						</div>
					{/if}
					<div>
						<Checkbox bind:checked={draft.casting}>{m.casting_vote()}</Checkbox>
					</div>
					<Checkbox bind:checked={draft.autoApply}>{m.auto_apply()}</Checkbox>
					<div>
						<Checkbox bind:checked={draft.allowMajorityPlaceholder}>
							{m.allow_majority()}
						</Checkbox>
					</div>
					<Button
						type="button"
						color="secondary"
						onclick={() => (removing = index)}
					>
						{m.category_remove({ number })}
					</Button>
				</fieldset>
			{/each}
			{#each inUse as entry (entry.key)}
				<Alert kind="danger">
					{m.category_in_use({
						key: entry.key,
						types: entry.types.join(", "),
					})}
				</Alert>
			{/each}
			<div class="flex flex-wrap items-center gap-2">
				<Button
					type="button"
					color="secondary"
					onclick={() => drafts!.push(emptyDraft())}
				>
					{m.category_add()}
				</Button>
				<Button type="submit" disabled={busy}>{m.categories_save()}</Button>
				{#if saved}
					<P role="status">{m.saved()}</P>
				{:else if saveFailed}
					<Alert kind="danger">{m.save_failed()}</Alert>
				{/if}
			</div>
		</form>
	{/if}
</section>

{#if removing !== undefined}
	{const name = $derived(drafts![removing]!.label || String(removing + 1))}
	<ConfirmDialog
		title={m.category_remove_title({ name })}
		confirmLabel={m.category_remove_confirm()}
		danger
		onconfirm={remove}
		onabort={() => (removing = undefined)}
	>
		{m.category_remove_consequence()}
	</ConfirmDialog>
{/if}
