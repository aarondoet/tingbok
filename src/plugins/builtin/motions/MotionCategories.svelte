<!--
	The vote categories of the instance, on the plugin admin page. A category that is a meeting type's default
	cannot be removed. Needs JavaScript.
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
		emptyDraft,
	} from "./categories.ts";
	import { BASES } from "./category.ts";
	import { m } from "./i18n.gen.js";

	const actions = usePluginActions("builtin:motions");

	const basisLabel = {
		cast: m.basis_cast,
		present: m.basis_present,
		members: m.basis_members,
	};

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
				{@const number = index + 1}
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
					<div class="flex flex-wrap items-end gap-2">
						<Field label={m.threshold_num()}>
							<Input bind:value={draft.num} inputmode="numeric" class="w-20" />
						</Field>
						<Field label={m.threshold_den()}>
							<Input bind:value={draft.den} inputmode="numeric" class="w-20" />
						</Field>
						<Field label={m.basis_label()}>
							<Select bind:value={draft.basis}>
								<!-- v8 ignore start -- generated fallbacks of interpolated names and values: the bases are fixed -->
								{#each BASES as basis (basis)}
									<option value={basis}>{basisLabel[basis]()}</option>
								{/each}
								<!-- v8 ignore stop -->
							</Select>
						</Field>
						<Field label={m.abstentions_label()}>
							<Select bind:value={draft.abstentions}>
								<option value="ignore">{m.abstentions_ignore()}</option>
								<option value="against">{m.abstentions_against()}</option>
							</Select>
						</Field>
					</div>
					<Checkbox bind:checked={draft.strict}>
						{m.threshold_strict()}
					</Checkbox>
					<div>
						<Checkbox bind:checked={draft.limit}>{m.limit_label()}</Checkbox>
					</div>
					{#if draft.limit}
						<div class="flex flex-wrap items-end gap-2">
							<Field label={m.limit_num()}>
								<Input
									bind:value={draft.limitNum}
									inputmode="numeric"
									class="w-20"
								/>
							</Field>
							<Field label={m.limit_den()}>
								<Input
									bind:value={draft.limitDen}
									inputmode="numeric"
									class="w-20"
								/>
							</Field>
							<Field label={m.limit_of()}>
								<Select bind:value={draft.limitOf}>
									<!-- v8 ignore start -- generated fallbacks of interpolated names and values: the bases are fixed -->
									{#each BASES as basis (basis)}
										<option value={basis}>{basisLabel[basis]()}</option>
									{/each}
									<!-- v8 ignore stop -->
								</Select>
							</Field>
							<Checkbox bind:checked={draft.limitStrict}>
								{m.limit_strict()}
							</Checkbox>
						</div>
					{/if}
					<Field label={m.quorum_label()} hint={m.quorum_hint()}>
						<Input bind:value={draft.quorum} inputmode="numeric" class="w-20" />
					</Field>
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
	{@const name = drafts![removing]!.label || String(removing + 1)}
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
