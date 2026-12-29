<!--
	The AI assistant beside the editor, for editors of a protocol that is not published: the recordings, the transcript
	by agenda item and the suggested texts. Nothing here is part of the protocol. Needs JavaScript, and shows nothing
	where the meeting type allows nothing.
-->
<script lang="ts">
	import type { SlotProps } from "@tingbok/plugin-sdk";
	import { useLive, usePluginActions } from "@tingbok/plugin-sdk/client";
	import {
		Alert,
		ConfirmDialog,
		type ConfirmationSnippet,
		Details,
		Heading,
		P,
		requestConfirmation,
	} from "@tingbok/plugin-sdk/ui";
	import { tick } from "svelte";
	import { m } from "./i18n.gen.js";
	import ItemCard from "./ItemCard.svelte";
	import { useText } from "./labels.ts";
	import Notice from "./Notice.svelte";
	import { passagesFor } from "./passages.ts";
	import Recordings from "./Recordings.svelte";
	import Transcript from "./Transcript.svelte";

	const { protocolId, canEdit }: SlotProps["protocol.sidebar"] = $props();

	const actions = usePluginActions("tingbok:ai-assist");
	type View = Awaited<ReturnType<typeof actions.panel>>;

	let view = $state.raw<View>();
	let hasFailed = $state(false);
	let isBusy = $state(false);
	let message = $state("");
	let problem = $state("");
	let page = $state<HTMLElement>();

	async function load() {
		try {
			view = await actions.panel({ protocolId });
			hasFailed = false;
		} catch {
			hasFailed = true;
		}
	}
	const live = useLive(
		"tingbok:ai-assist/changed",
		() => (canEdit ? { protocolId } : undefined),
		load,
	);
	$effect(() => {
		if (canEdit) void load();
	});

	const isWaiting = $derived(
		view !== undefined &&
			(view.recordings.some(
				({ parts, heard, failed, assigning }) =>
					assigning === "waiting" || (heard < parts && failed === undefined),
			) ||
				view.items.some(({ suggestion }) => suggestion?.state === "writing")),
	);
	/** How often to ask while something is on its way and changes are not reported. */
	const ASK_MS = 10_000;
	$effect(() => {
		if (!isWaiting || live.connected) return;
		const timer = setInterval(load, ASK_MS);
		return () => clearInterval(timer);
	});

	// These are read only below, where the view is there.
	const starts = $derived(
		new Map(
			view!.items.flatMap(({ anchor, start }) => {
				const index = view!.passages.findIndex(({ id }) => id === start);
				return index === -1 ? [] : [[anchor, index] as const];
			}),
		),
	);
	/** What was said before the first agenda item, or everything while no item has a start. */
	const before = $derived(
		view!.passages.slice(
			0,
			Math.min(view!.passages.length, ...starts.values()),
		),
	);
	const isShown = $derived(
		view !== undefined &&
			(view.writes ||
				view.hears ||
				view.recordings.length > 0 ||
				view.items.some(({ suggestion }) => suggestion !== undefined)),
	);

	/** Does something and shows how it is afterwards. `focus` names the item whose button disappeared. */
	async function run(
		work: () => Promise<{ done?: string; problem?: string } | void>,
		focus?: string,
	) {
		isBusy = true;
		message = "";
		problem = "";
		try {
			const answer = await work();
			await load();
			message = answer?.done ?? "";
			problem = answer?.problem ?? "";
		} catch {
			problem = m.action_failed();
		} finally {
			isBusy = false;
		}
		if (focus === undefined) return;
		await tick();
		page
			?.querySelector<HTMLElement>(
				`[data-item="${CSS.escape(focus)}"] button:enabled`,
			)
			?.focus();
	}

	const suggest = (anchor: string) =>
		run(async () => {
			const first = await actions.suggest({ protocolId, anchor });
			if (first.problem === undefined) return;
			if (first.problem !== "notice") {
				return { problem: useText(first.problem) };
			}
			// The first time, and again after the administrators have changed the notice.
			const { notice } = await actions.panel({ protocolId });
			if (!(await requestConfirmation(confirmNotice, notice.text))) return;
			await actions.confirmNotice({ protocolId, notice: notice.hash });
			const { problem } = await actions.suggest({ protocolId, anchor });
			return problem === undefined ? undefined : { problem: useText(problem) };
		}, anchor);
	const accept = (id: string, anchor: string) =>
		run(async () => {
			const { problem } = await actions.accept({ protocolId, id });
			if (problem === undefined) return { done: m.accepted() };
			return { problem: problem === "item" ? m.use_item() : m.accept_gone() };
		}, anchor);
</script>

{#snippet confirmNotice({
	data,
	confirm,
	abort,
}: Parameters<ConfirmationSnippet<string>>[0])}
	<ConfirmDialog
		title={m.notice_dialog()}
		confirmLabel={m.notice_confirm()}
		onconfirm={confirm}
		onabort={abort}
	>
		<Notice text={data} />
	</ConfirmDialog>
{/snippet}

{#if canEdit && hasFailed && view === undefined}
	<Alert kind="danger">{m.panel_failed()}</Alert>
{:else if canEdit && view !== undefined && isShown}
	{const current = $derived(view)}
	<section class="space-y-3" aria-labelledby="ai-assist-title" bind:this={page}>
		<Heading level={2} id="ai-assist-title">{m.title()}</Heading>
		<P class="text-sm text-muted">{m.panel_intro()}</P>
		<div aria-live="polite">
			{#if message !== ""}<P>{message}</P>{/if}
		</div>
		{#if problem !== ""}
			<Alert kind="danger"><p role="alert">{problem}</p></Alert>
		{/if}
		{#if current.hears || current.recordings.length > 0}
			<Recordings
				{protocolId}
				recordings={current.recordings}
				canUpload={current.hears}
				notice={current.notice}
				onchange={load}
			/>
		{/if}
		{#if before.length > 0}
			<Details>
				{#snippet summary()}
					{starts.size === 0 ? m.transcript_all() : m.transcript_before()}
				{/snippet}
				<Transcript passages={before} />
			</Details>
		{/if}
		{#each current.items as item (item.anchor)}
			<ItemCard
				{item}
				own={passagesFor(item.anchor, { starts, passages: current.passages })}
				passages={current.passages}
				canSuggest={current.writes &&
					(!item.internal || current.writesInternal)}
				{isBusy}
				onstart={(passage) =>
					run(async () => {
						const { saved } = await actions.setStart({
							protocolId,
							anchor: item.anchor,
							passage,
						});
						if (!saved) return { problem: m.use_item() };
					})}
				onsuggest={() => suggest(item.anchor)}
				onaccept={(id) => accept(id, item.anchor)}
				ondiscard={(id) =>
					run(async () => {
						await actions.discard({ protocolId, id });
					}, item.anchor)}
				onretry={(id) =>
					run(async () => {
						await actions.retry({ protocolId, id });
					}, item.anchor)}
			/>
		{/each}
	</section>
{/if}
