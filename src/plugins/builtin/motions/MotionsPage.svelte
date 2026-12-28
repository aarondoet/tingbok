<!--
	All motions across protocols, newest first, with filters by meeting type, status (undecided included),
	category and proposer, and the number of undecided motions per type. Needs JavaScript.
-->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import {
		A,
		Alert,
		Badge,
		Button,
		Field,
		Heading,
		Input,
		NoScriptNotice,
		P,
		Select,
	} from "@tingbok/plugin-sdk/ui";
	import { onMount } from "svelte";
	import { STATUSES } from "./block.ts";
	import CategoryLine from "./CategoryLine.svelte";
	import { m } from "./i18n.gen.js";
	import { statusColour, statusLabel } from "./labels.ts";
	import Proposers from "./Proposers.svelte";
	import VoteBar from "./VoteBar.svelte";

	const actions = usePluginActions("builtin:motions");
	type Answer = Awaited<ReturnType<typeof actions.list>>;

	let answer = $state.raw<Answer | undefined>();
	let failed = $state(false);
	let filter = $state({
		status: "",
		category: "",
		proposer: "",
		typeId: "",
	});

	let generation = 0;
	async function load() {
		const mine = ++generation;
		failed = false;
		try {
			const found = await actions.list({
				...(filter.status ? { status: filter.status as "undecided" } : {}),
				...(filter.category ? { category: filter.category } : {}),
				...(filter.proposer ? { proposer: filter.proposer } : {}),
				...(filter.typeId ? { typeId: filter.typeId } : {}),
			});
			if (mine === generation) answer = found;
		} catch {
			if (mine === generation) failed = true;
		}
	}
	onMount(load);

	function apply(event: SubmitEvent) {
		event.preventDefault();
		void load();
	}

	function showUndecided(typeId: string) {
		filter.typeId = typeId;
		filter.status = "undecided";
		void load();
	}
</script>

<div class="space-y-4">
	<Heading level={1}>{m.page_list_title()}</Heading>
	<NoScriptNotice />

	<form
		role="search"
		aria-label={m.filter_label()}
		class="flex flex-wrap items-end gap-3"
		onsubmit={apply}
	>
		<Field label={m.filter_type()}>
			<Select bind:value={filter.typeId}>
				<option value="">{m.filter_all_types()}</option>
				<!-- v8 ignore start -- generated fallbacks of interpolated names and values: the data is typed and loaded once, so the null path never runs -->
				{#each answer?.types ?? [] as type (type.id)}
					<option value={type.id}>{type.name}</option>
				{/each}
				<!-- v8 ignore stop -->
			</Select>
		</Field>
		<Field label={m.status_label()}>
			<Select bind:value={filter.status}>
				<option value="">{m.filter_any()}</option>
				<option value="undecided">{m.status_undecided()}</option>
				<!-- v8 ignore start -- generated fallbacks of interpolated names and values: the statuses are fixed -->
				{#each STATUSES as status (status)}
					<option value={status}>{statusLabel(status)}</option>
				{/each}
				<!-- v8 ignore stop -->
			</Select>
		</Field>
		<Field label={m.filter_category()}>
			<Select bind:value={filter.category}>
				<option value="">{m.filter_any()}</option>
				<!-- v8 ignore start -- generated fallbacks of interpolated names and values: the data is typed and loaded once, so the null path never runs -->
				{#each answer?.categories ?? [] as category (category.key)}
					<option value={category.key}>{category.label}</option>
				{/each}
				<!-- v8 ignore stop -->
			</Select>
		</Field>
		<Field label={m.filter_proposer()}>
			<Input bind:value={filter.proposer} />
		</Field>
		<Button type="submit">{m.filter_apply()}</Button>
	</form>

	{#if failed}
		<Alert kind="danger">{m.failed()}</Alert>
	{:else if answer === undefined}
		<P role="status">{m.loading()}</P>
	{:else}
		{#if answer.types.length > 0}
			<section aria-labelledby="motion-counts">
				<Heading level={2} id="motion-counts">{m.counts_label()}</Heading>
				<ul class="flex flex-wrap gap-2">
					{#each answer.types as type (type.id)}
						<li>
							<Button color="secondary" onclick={() => showUndecided(type.id)}>
								{m.count_type({ name: type.name, count: type.undecided })}
							</Button>
						</li>
					{/each}
				</ul>
			</section>
		{/if}
		{#if answer.motions.length === 0}
			<P>{m.list_empty()}</P>
		{:else}
			<ul class="space-y-3 text-sm" aria-label={m.page_list_title()}>
				{#each answer.motions as motion (motion.id)}
					<li class="space-y-1 border-s-2 border-border ps-2">
						<p class="flex flex-wrap items-center gap-2">
							<A standalone href={`/x/builtin/motions/${motion.id}`}>
								{m.motion_name({ id: motion.id })}
							</A>
							<Badge color={statusColour(motion.status)}>
								{statusLabel(motion.status)}
							</Badge>
							{#if motion.draft}<Badge color="warning">{m.draft()}</Badge>{/if}
							<span>{`${motion.typeName} · ${motion.createdOn}`}</span>
							<span>
								{motion.outside && motion.appearances === 0
									? m.outside()
									: m.appearances({ count: motion.appearances })}
							</span>
						</p>
						<p class="whitespace-pre-wrap">{motion.body}</p>
						<Proposers proposers={motion.proposers} />
						{#if motion.category}
							<CategoryLine category={motion.category} />
						{/if}
						{#if motion.votes}<VoteBar votes={motion.votes} />{/if}
					</li>
				{/each}
			</ul>
		{/if}
	{/if}
</div>
