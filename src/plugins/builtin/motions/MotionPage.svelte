<!--
	A motion's page, `/x/builtin/motions/<id>`: what it says now and every protocol it appears in, with the
	status and votes there. Needs JavaScript.
-->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import {
		A,
		Alert,
		Badge,
		Heading,
		NoScriptNotice,
		P,
	} from "@tingbok/plugin-sdk/ui";
	import { untrack } from "svelte";
	import type { PlaceDto } from "./actions.ts";
	import CategoryLine from "./CategoryLine.svelte";
	import { m } from "./i18n.gen.js";
	import { statusColour, statusLabel, votesText } from "./labels.ts";
	import Proposers from "./Proposers.svelte";
	import VoteBar from "./VoteBar.svelte";

	const { params }: { params: Record<string, string> } = $props();

	const actions = usePluginActions("builtin:motions");
	type Answer = Awaited<ReturnType<typeof actions.get>>;

	let answer = $state.raw<Answer | undefined>();
	let failed = $state(false);

	// Another motion's page is the same component, so it loads again when the number changes.
	let generation = 0;
	async function load(id: string) {
		const mine = ++generation;
		answer = undefined;
		failed = false;
		try {
			const found = await actions.get({ id });
			if (mine === generation) answer = found;
		} catch {
			if (mine === generation) failed = true;
		}
	}
	const id = $derived(params.id!);
	$effect(() => {
		const wanted = id;
		untrack(() => void load(wanted));
	});

	const motion = $derived(answer?.motion);

	const href = (place: PlaceDto) =>
		`/protocols/${place.slug}${place.agendaAnchor ? `#${place.agendaAnchor}` : ""}`;
	const sheet = (place: PlaceDto) =>
		`/api/v1/plugins/builtin/motions/sheets/${place.protocolId}/${id}`;
</script>

<div class="space-y-4">
	<Heading level={1}>{m.motion_name({ id })}</Heading>
	<NoScriptNotice />
	<P><A standalone href="/x/builtin/motions">{m.back_to_list()}</A></P>

	{#if failed}
		<Alert kind="danger">{m.failed()}</Alert>
	{:else if answer === undefined}
		<P role="status">{m.loading()}</P>
	{:else if motion === undefined}
		<Alert kind="info">{m.detail_missing()}</Alert>
	{:else}
		<p class="flex flex-wrap items-center gap-2">
			<Badge color={statusColour(motion.status)}>
				{statusLabel(motion.status)}
			</Badge>
			{#if motion.draft}<Badge color="warning">{m.draft()}</Badge>{/if}
			<span>{motion.typeName}</span>
		</p>
		<p class="whitespace-pre-wrap">{motion.body}</p>
		<div class="space-y-1 text-sm">
			<Proposers proposers={motion.proposers} />
			{#if !answer.people && motion.proposers.length > 0}
				<p>{m.enable_people()}</p>
			{/if}
			{#if motion.category}
				<CategoryLine category={motion.category} />
			{/if}
			{#if motion.votes}<VoteBar votes={motion.votes} />{/if}
		</div>
		<section class="space-y-2" aria-labelledby="motion-places">
			<Heading level={2} id="motion-places">{m.places_title()}</Heading>
			<ol class="space-y-2 text-sm">
				{#each answer.places as place, index (index)}
					<li class="border-s-2 border-border ps-2">
						<p class="flex flex-wrap items-center gap-1">
							<A standalone href={href(place)}>{place.title}</A>
							<span>{`${place.typeName} · ${place.date}`}</span>
						</p>
						<p class="flex flex-wrap items-center gap-1">
							<Badge>
								{place.kind === "occurrence"
									? m.place_occurrence()
									: m.place_reference()}
							</Badge>
							{#if place.draft}
								<Badge color="warning">{m.draft()}</Badge>
							{:else}
								<Badge color="success">{m.place_published()}</Badge>
							{/if}
							{#if place.internal}
								<Badge>{m.place_internal()}</Badge>
							{/if}
						</p>
						{#if place.agendaTitle}
							<p>{m.place_agenda({ title: place.agendaTitle })}</p>
						{/if}
						{#if place.kind === "occurrence"}
							<p>{m.place_status({ status: statusLabel(place.status) })}</p>
							{#if place.votes}<p>{votesText(place.votes)}</p>{/if}
						{/if}
						{#if place.sheet}
							<p>
								<A standalone href={sheet(place)} rel="external" download>
									{m.download_sheet({ date: place.date })}
								</A>
							</p>
						{/if}
					</li>
				{/each}
			</ol>
		</section>
	{/if}
</div>
