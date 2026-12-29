<!--
	The editors of one protocol (P6-4): the visual, source and preview panes on the protocol's room. The
	room is read-only for readers without edit permission. The page renders this component only when the
	protocol can be opened; without JavaScript the page shows the read-only view instead (`<noscript>`).
-->
<script lang="ts">
	import { getContext, onMount, untrack } from "svelte";
	import { RUNTIME_CONTEXT } from "@tingbok/plugin-sdk/client";
	import type { ClientRuntime } from "#lib/plugin-runtime/client/runtime.ts";
	import type { LintItems } from "#lib/plugin-runtime/occurrences.ts";
	import { Awareness } from "@y/protocols/awareness";
	import * as Y from "@y/y";
	import { personSource, tagSource } from "#lib/editor/source/autocomplete.ts";
	import PaneBar from "#lib/editor/preview/PaneBar.svelte";
	import PreviewPane from "#lib/editor/preview/PreviewPane.svelte";
	import { createPublicFolds } from "#lib/editor/preview/public-folds.svelte.ts";
	import { panesOf, type Layout } from "#lib/editor/preview/layout.ts";
	import { previewBlocks } from "#lib/editor/preview/render.ts";
	import { createFoldStore, type FoldStore } from "#lib/editor/fold.svelte.ts";
	import {
		frontMatterClaims,
		syntaxRegistry,
	} from "#lib/plugin-runtime/client/syntax.ts";
	import ConnectionStatus from "#lib/editor/connection/ConnectionStatus.svelte";
	import {
		RoomConnection,
		type RoomState,
	} from "#lib/editor/connection/room.ts";
	import SourceEditor from "#lib/editor/source/SourceEditor.svelte";
	import VisualEditor from "#lib/editor/visual/VisualEditor.svelte";
	import { SvelteURL } from "svelte/reactivity";
	import type { ProtocolStatus } from "@tingbok/plugin-sdk";
	import { createQuickFixes } from "#lib/editor/diagnostics/quickfixes.ts";
	import { m } from "#lib/i18n/generated/messages.js";
	import { Temporal } from "#lib/time/temporal.ts";
	import { attachmentsUrl } from "#lib/attachments.ts";
	import PublishDialog from "./PublishDialog.svelte";
	import { agendaLockOf, type AgendaLock } from "#lib/editor/agenda-lock.ts";
	import { Button } from "@tingbok/plugin-sdk/ui";
	import { setProtocolLayout } from "#lib/remote/layout.remote.ts";
	import {
		claimsBeyondDeclared,
		type MeetingTypeDefinition,
	} from "#lib/syntax/frontmatter.ts";
	import type { DirectoryEntry } from "#lib/syntax/lint.ts";

	type Props = {
		protocolId: string;
		/** Whether the user may change the text; the room is read-only otherwise. */
		canEdit: boolean;
		/** Whether the protocol is planned: its agenda items then start collapsed. */
		planned: boolean;
		/** The protocol's status; the quick fixes read it. */
		status: ProtocolStatus;
		/** When the protocol first became a draft, once it has; a relative reminder counts from it. */
		draftedAt?: Temporal.Instant | null;
		/** The protocol's date, as the lint rules see it (a date, or a date and a time). */
		protocolDate: Temporal.PlainDate | Temporal.PlainDateTime;
		/** The protocol's type, and the settings snapshot of the running plugins for the lint rules. */
		pluginRules: {
			type: { id: string; shortName: string };
			settings: Record<string, unknown>;
		};
		layout: Layout;
		locale: string;
		timeZone: string;
		/** The protocol's meeting type: its front matter is checked against the type's schema, as publishing checks it. */
		meetingType: MeetingTypeDefinition;
		/**
		 * The people the lint checks mentions against: their handles, archived ones flagged. Absent while no
		 * plugin provides a directory.
		 */
		directory: DirectoryEntry[] | undefined;
		/** The `#tag` names the editor may complete: the tags of the protocols it may read internally. */
		tags: string[];
		/** The IDs the plugins know, for the lint of unknown and reopened items. */
		items?: LintItems;
		userName: string;
		slug: string;
		/** The protocol's attachments the reader may see; the lint checks image references against them. */
		attachments: {
			name: string;
			access: "public" | "internal";
			mime: string;
		}[];
		/** The reader may upload: a pasted or dropped image becomes an attachment. */
		canUpload: boolean;
		/** The user may publish the draft: the publish dialog opens from the bar. */
		canPublish?: boolean;
		/** The protocol's version, which the publish form sends back. */
		version?: number;
		/** The effective indexing of the public page, shown in the publish dialog. */
		indexing?: "index" | "noindex";
		hasInternal?: boolean;
		/** The protocol's title, for the dialog. */
		title?: string;
		/** The user may change the search engine choice; the publish dialog links to it. */
		canChangeIndexing?: boolean;
		/** When the agenda was locked, once it is; the editors then keep its headings and their order (the page shows the notice). */
		agendaLockedAt?: Temporal.Instant | null;
		/** The user may change a locked agenda's headings and their order (`core:protocol.agenda.override`). */
		canOverrideAgenda?: boolean;
	};
	let {
		protocolId,
		canEdit,
		planned,
		status: protocolStatus,
		draftedAt,
		protocolDate,
		pluginRules,
		layout: initial,
		locale,
		timeZone,
		meetingType,
		directory,
		tags,
		items = { earlierOccurrences: [], knownNamespaces: [] },
		userName,
		slug,
		attachments: initialAttachments,
		canUpload,
		canPublish = false,
		version = 1,
		indexing = "index",
		hasInternal = false,
		title = "",
		canChangeIndexing = false,
		agendaLockedAt = null,
		canOverrideAgenda = false,
	}: Props = $props();

	let publishOpen = $state(false);
	/** The latest "Go to text" request from the publish dialog; each one is a new object. */
	let goTo = $state.raw<{ offset: number } | undefined>();
	function goToText(offset: number): void {
		goTo = { offset };
	}

	// The blocks of the enabled plugins are part of the editors' syntax, and their renderers draw them in the
	// preview (the root layout provides both).
	const registry = syntaxRegistry();
	// The front-matter keys the enabled plugins own: the lint checks them and does not call them unused.
	const claims = $derived(
		claimsBeyondDeclared(frontMatterClaims(), meetingType),
	);
	const runtime = getContext<ClientRuntime | undefined>(RUNTIME_CONTEXT);
	// The protocol of an open page does not change, like its room.
	const endpoint = attachmentsUrl(untrack(() => slug));
	let attachments = $state.raw(untrack(() => initialAttachments));

	/** Stores files as internal attachments and answers the ones stored (the attachment picker inserts them). */
	async function uploadAttachments(
		files: File[],
	): Promise<(typeof attachments)[number][]> {
		const stored: (typeof attachments)[number][] = [];
		for (const file of files) {
			const body = new FormData();
			body.set("file", file);
			body.set("access", "internal");
			body.set("renameIfTaken", "1");
			const response = await fetch(endpoint, {
				method: "POST",
				body,
				headers: { accept: "application/json" },
			});
			if (!response.ok) {
				status = m.attachments_upload_failed();
				continue;
			}
			const created = (await response.json()) as (typeof attachments)[number];
			attachments = [...attachments, created];
			stored.push(created);
		}
		return stored;
	}

	/** Stores pasted or dropped images as internal attachments and answers the Markdown that shows them. */
	async function uploadImages(files: File[]): Promise<string | undefined> {
		const stored = await uploadAttachments(files);
		if (stored.length === 0) return undefined;
		return stored
			.map((created) => `![](${encodeURIComponent(created.name)})\n`)
			.join("");
	}
	/** The completions of the source editor: `@person` from the people directory, `#tag` from the protocols' tags. */
	const completionSources = $derived([
		personSource(directory ?? []),
		tagSource(tags),
	]);
	/** What the plugins' lint rules read: the protocol, its type and the plugins' settings. */
	const rules = $derived({
		protocol: {
			id: protocolId,
			date: protocolDate,
			status: protocolStatus,
		},
		type: pluginRules.type,
		settings: pluginRules.settings,
	});
	const lint = $derived({
		registry,
		meetingType,
		claims,
		rules,
		context: {
			locale,
			timeZone,
			directory,
			attendees: [],
			...items,
			attachments,
			now: Temporal.Now.instant(),
			...(draftedAt === null || draftedAt === undefined ? {} : { draftedAt }),
		},
	});
	// The quick fixes of the protocol: only a user who may edit it gets them.
	const quickFixes = $derived(
		canEdit
			? createQuickFixes({
					registry,
					lint,
					rules,
					now: Temporal.Now.instant,
					draftedAt: draftedAt ?? undefined,
				})
			: undefined,
	);
	const user = $derived({ name: userName, color: "#2563eb" });

	let ytext = $state.raw<Y.Node | undefined>();
	let awareness = $state.raw<Awareness | undefined>();
	let folds = $state.raw<FoldStore | undefined>();
	let connectionState = $state.raw<RoomState | undefined>();
	const readOnly = $derived(
		!canEdit || connectionState?.readOnly !== undefined,
	);
	// Locked when the page loaded it locked, and at once when the server refuses a change of the agenda.
	const agendaLock = $derived<AgendaLock>(
		agendaLockOf({
			lockedAt: agendaLockedAt !== null,
			refusal: connectionState?.refusal,
			override: canOverrideAgenda,
		}),
	);
	const publicFolds = createPublicFolds();
	let connection = $state.raw<RoomConnection | undefined>();

	/** The layout shown; a choice is stored for the user, and reverted when the store refuses it. */
	let layout = $state<Layout>(untrack(() => initial));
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

	// The bar and the status render only once the room, the text and the folds exist (set together in
	// onMount), so the handlers below never see them missing.
	function collapseAll(): void {
		if (publicView) {
			publicFolds.collapseAll(
				previewBlocks(ytext!.toString(), registry.parseOptions)
					.filter((block) => block.kind === "heading")
					.map((block) => block.start),
			);
		} else {
			folds!.collapseAll();
		}
	}

	function expandAll(): void {
		if (publicView) publicFolds.expandAll();
		else folds!.expandAll();
	}

	onMount(() => {
		const doc = new Y.Doc();
		const awarenessState = new Awareness(doc);
		// `https:` becomes `wss:` and `http:` becomes `ws:`.
		const socket = new SvelteURL(`/collab/${protocolId}`, location.href);
		socket.protocol = socket.protocol.replace("http", "ws");
		const room = new RoomConnection({
			doc,
			awareness: awarenessState,
			url: socket.href,
			readOnly: canEdit ? undefined : "permission",
			onChange: (next) => {
				connectionState = next;
			},
		});
		const text = doc.get("source") as Y.Node;
		ytext = text;
		awareness = awarenessState;
		connection = room;
		connectionState = room.state;
		const store = createFoldStore(text, registry);
		folds = store;

		// A planned protocol opens with its agenda items collapsed (SPEC 7.7), once its text has arrived, unless the
		// user has already collapsed or expanded everything.
		let applied = false;
		const applyInitialFolds = () => {
			if (applied || text.toString() === "") return;
			applied = true;
			if (store.chosen === "collapsed") store.collapseAll();
			if (store.chosen !== undefined || !planned) return;
			store.replaceCollapsed(
				previewBlocks(text.toString(), registry.parseOptions)
					.filter((block) => block.kind === "heading" && block.level === 2)
					.map((block) => block.start),
			);
		};
		text.observe(applyInitialFolds);

		return () => {
			text.unobserve(applyInitialFolds);
			store.destroy();
			room.close();
			connection = undefined;
			doc.destroy();
		};
	});
</script>

{#if ytext !== undefined && awareness !== undefined && folds !== undefined}
	<PaneBar
		{layout}
		{publicView}
		onLayout={chooseLayout}
		onPublicView={(next) => (publicView = next)}
		onCollapseAll={collapseAll}
		onExpandAll={expandAll}
	/>
	{#if canPublish}
		<div>
			<Button type="button" onclick={() => (publishOpen = true)}>
				{m.protocol_action_publish()}
			</Button>
		</div>
		<PublishDialog
			bind:open={publishOpen}
			{title}
			{protocolId}
			{version}
			{ytext}
			{registry}
			{lint}
			{quickFixes}
			canEdit={!readOnly}
			{indexing}
			{hasInternal}
			onGoTo={goToText}
			{canChangeIndexing}
		/>
	{/if}
	<p class="sr-only" role="status" aria-live="polite">{status}</p>
	<ConnectionStatus
		state={connectionState!}
		onReconnect={() => connection!.reconnectNow()}
	/>
	<div class="panes">
		{#if panes.visual}
			<VisualEditor
				{protocolId}
				{ytext}
				{awareness}
				{registry}
				{user}
				{locale}
				{timeZone}
				{folds}
				{readOnly}
				{agendaLock}
				{lint}
				{quickFixes}
				{goTo}
				{attachments}
				{tags}
				draftedAt={draftedAt ?? undefined}
				onUpload={canUpload ? uploadAttachments : undefined}
			/>
		{/if}
		{#if panes.source}
			<SourceEditor
				{protocolId}
				{ytext}
				{awareness}
				{registry}
				{lint}
				{quickFixes}
				{user}
				{folds}
				{readOnly}
				{agendaLock}
				onImageFiles={canUpload && !readOnly ? uploadImages : undefined}
				{goTo}
				{completionSources}
			/>
		{/if}
		{#if panes.preview}
			<PreviewPane
				{protocolId}
				{ytext}
				{registry}
				{locale}
				{timeZone}
				{folds}
				{publicFolds}
				{publicView}
				canEdit={!readOnly}
				renderer={(lang) => runtime?.renderer(lang)}
			/>
		{/if}
	</div>
{/if}

<style>
	.panes {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 28rem), 1fr));
		gap: 0.5rem;
	}
</style>
