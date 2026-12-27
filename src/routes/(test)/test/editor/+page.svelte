<!--
	Test-only: the editors and the preview on one protocol's room, `?protocol=<id>&name=<user>`. The end-to-end
	tests open it on two instances to see the co-editing converge, and check the layout. Marker:
	tingbok-test-route.
-->
<script lang="ts">
	import { onMount, untrack } from "svelte";
	import { page } from "$app/state";
	import type { Awareness } from "@y/protocols/awareness";
	import type * as Y from "@y/y";
	import { createQuickFixes } from "#lib/editor/diagnostics/quickfixes.ts";
	import { Temporal } from "#lib/time/temporal.ts";
	import SourceEditor from "#lib/editor/source/SourceEditor.svelte";
	import VisualEditor from "#lib/editor/visual/VisualEditor.svelte";
	import { createFoldStore, type FoldStore } from "#lib/editor/fold.svelte.ts";
	import PaneBar from "#lib/editor/preview/PaneBar.svelte";
	import PreviewPane from "#lib/editor/preview/PreviewPane.svelte";
	import { panesOf, type Layout } from "#lib/editor/preview/layout.ts";
	import { createPublicFolds } from "#lib/editor/preview/public-folds.svelte.ts";
	import { foldableStarts, shownText } from "#lib/editor/preview/rows.ts";
	import { m } from "#lib/i18n/generated/messages.js";
	import { setProtocolLayout } from "#lib/remote/layout.remote.ts";
	import ConnectionStatus from "#lib/editor/connection/ConnectionStatus.svelte";
	import type {
		RoomConnection,
		RoomState,
	} from "#lib/editor/connection/room.ts";
	import { openTestRoom, testRegistry } from "./room.ts";
	import type { PageData } from "./$types";

	let { data }: { data: PageData } = $props();

	const registry = testRegistry();
	const lint = $derived({
		registry,
		context: {
			locale: data.locale,
			timeZone: data.timeZone,
			directory: [],
			attendees: [],
			earlierOccurrences: [],
			attachments: [],
		},
	});
	// Test-only: the type, the date and the clock are fixed, as the core fixes need none of them.
	const quickFixes = $derived(
		createQuickFixes({
			registry,
			lint,
			rules: {
				protocol: {
					id: page.url.searchParams.get("protocol") ?? "",
					date: Temporal.PlainDate.from("2026-01-01"),
					status: "in-progress",
				},
				type: { id: "test", shortName: "Test" },
				settings: {},
			},
			now: () => Temporal.Now.instant(),
		}),
	);
	const user = {
		name: page.url.searchParams.get("name") ?? "Tester",
		color: "#2563eb",
	};

	let ytext = $state.raw<Y.Node | undefined>();
	let awareness = $state.raw<Awareness | undefined>();
	let folds = $state.raw<FoldStore | undefined>();
	let connection = $state.raw<RoomConnection | undefined>();
	let connectionState = $state.raw<RoomState | undefined>();
	const readOnly = $derived(connectionState?.readOnly !== undefined);
	const publicFolds = createPublicFolds();

	/** The layout shown; a choice is stored for the user, and reverted when the store refuses it. */
	let layout = $state<Layout>(untrack(() => data.layout));
	let publicView = $state(false);
	let status = $state("");
	const panes = $derived(panesOf(layout));

	function chooseLayout(next: Layout): void {
		const previous = layout;
		layout = next;
		status = "";
		setProtocolLayout({ layout: next }).catch(() => {
			layout = previous;
			status = m.layout_save_failed();
		});
	}

	function collapseAll(): void {
		if (publicView) {
			publicFolds.collapseAll(
				foldableStarts(shownText(ytext?.toString() ?? "", true), registry),
			);
		} else {
			folds?.collapseAll();
		}
	}

	function expandAll(): void {
		if (publicView) publicFolds.expandAll();
		else folds?.expandAll();
	}

	onMount(() => {
		const room = openTestRoom(page.url.searchParams.get("protocol") ?? "", {
			readOnly:
				page.url.searchParams.get("readonly") === "permission"
					? "permission"
					: undefined,
			onChange: (next) => {
				connectionState = next;
			},
		});
		if (room === undefined) return;
		ytext = room.ytext;
		awareness = room.awareness;
		connection = room.connection;
		connectionState = room.connection.state;
		folds = createFoldStore(room.ytext, registry);
		return () => {
			folds?.destroy();
			room.close();
		};
	});
</script>

<svelte:head>
	<title>{m.source_editor_label()}</title>
</svelte:head>

<main>
	<h1>{m.source_editor_label()}</h1>
	<noscript>
		<p>{m.source_editor_noscript()}</p>
	</noscript>
	{#if ytext !== undefined && awareness !== undefined && folds !== undefined}
		<PaneBar
			{layout}
			{publicView}
			onLayout={chooseLayout}
			onPublicView={(next) => (publicView = next)}
			onCollapseAll={collapseAll}
			onExpandAll={expandAll}
		/>
		<p class="sr-only" role="status" aria-live="polite">{status}</p>
		{#if connectionState !== undefined}
			<ConnectionStatus
				state={connectionState}
				onReconnect={() => connection?.reconnectNow()}
			/>
		{/if}
		<div class="panes">
			{#if panes.visual}
				<VisualEditor
					{ytext}
					{awareness}
					{registry}
					{user}
					locale={data.locale}
					timeZone={data.timeZone}
					{folds}
					{readOnly}
					{lint}
					{quickFixes}
				/>
			{/if}
			{#if panes.source}
				<SourceEditor
					{ytext}
					{awareness}
					{registry}
					{lint}
					{quickFixes}
					{user}
					{folds}
					{readOnly}
				/>
			{/if}
			{#if panes.preview}
				<PreviewPane
					protocolId="test-protocol"
					{ytext}
					{registry}
					locale="en"
					timeZone="UTC"
					{folds}
					{publicFolds}
					{publicView}
				/>
			{/if}
		</div>
	{/if}
</main>

<style>
	.panes {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 28rem), 1fr));
		gap: 0.5rem;
	}
</style>
