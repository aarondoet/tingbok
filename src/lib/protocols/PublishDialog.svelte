<!--
	The publish dialog (P7-4, SPEC 10.5): the blockers of the lint gate as a checklist with the ignore
	actions of the diagnostics, the errors that are already ignored (collapsed, with their reasons), a
	note on the public version and the effective indexing of the public page, and the "Publish protocol"
	form. The server checks the gate again, so this list is a convenience. Needs JavaScript, like the
	editors it lives in.
-->
<script lang="ts">
	import { tick } from "svelte";
	import type * as Y from "@y/y";
	import {
		Alert,
		Button,
		Details,
		Form,
		Heading,
		Modal,
		P,
	} from "@tingbok/plugin-sdk/ui";
	import HelpLink from "#lib/docs/HelpLink.svelte";
	import { failureText } from "#lib/errors.ts";
	import DiagnosticEntry from "#lib/editor/diagnostics/DiagnosticEntry.svelte";
	import {
		outcomeMessage,
		runAction,
	} from "#lib/editor/diagnostics/actions.ts";
	import type { IgnoreAction } from "#lib/editor/diagnostics/ignore.ts";
	import {
		type DiagnosticItem,
		diagnosticItems,
	} from "#lib/editor/diagnostics/items.ts";
	import { m } from "#lib/i18n/generated/messages.js";
	import { publish } from "#lib/remote/protocols.remote.ts";
	import { ProtocolAction } from "#lib/remote/protocols.schema.ts";
	import {
		fixOutcomeMessage,
		type QuickFixes,
	} from "#lib/editor/diagnostics/quickfixes.ts";
	import { blocksPublish } from "#lib/syntax/diagnostics.ts";
	import type { LintOptions } from "#lib/syntax/lint.ts";
	import type { SyntaxRegistry } from "#lib/syntax/registry.ts";

	type Props = {
		open?: boolean;
		title: string;
		protocolId: string;
		version: number;
		ytext: Y.Node;
		registry: SyntaxRegistry;
		lint: LintOptions;
		/** The quick fixes of the editors, for a user who may edit; the checklist offers them too. */
		quickFixes?: QuickFixes;
		canEdit: boolean;
		/** The effective indexing of the public page. */
		indexing: "index" | "noindex";
		hasInternal: boolean;
		/** "Go to text": the dialog closes and the editors move their cursor to the offset. */
		onGoTo?: (offset: number) => void;
		/** The user may change the protocol's search engine choice, which the page shows under `#search-engines`. */
		canChangeIndexing?: boolean;
	};
	let {
		open = $bindable(false),
		title,
		protocolId,
		version,
		ytext,
		registry,
		lint,
		quickFixes,
		canEdit,
		indexing,
		hasInternal,
		onGoTo,
		canChangeIndexing = false,
	}: Props = $props();

	/**
	 * The native dialog returns the focus to the button that opened it when it closes, so the editors
	 * get the request after the close has been applied, and then keep the focus.
	 */
	async function goTo(item: DiagnosticItem): Promise<void> {
		const offset = item.diagnostic.anchor.offsets.start;
		open = false;
		await tick();
		onGoTo?.(offset);
	}

	let items = $state.raw<DiagnosticItem[]>([]);
	let announcement = $state("");
	/** Why the last publish was refused (a plugin's veto or a conflict), shown in the dialog. */
	let refusal = $state<string | undefined>();
	const origin = {};

	function refresh(): void {
		items = diagnosticItems(ytext.toString(), lint, quickFixes);
	}

	// The list follows the text while the dialog is open (an ignore action edits it).
	$effect(() => {
		if (!open) return;
		refresh();
		ytext.observe(refresh);
		return () => ytext.unobserve(refresh);
	});

	const blockers = $derived(
		items.filter((item) => blocksPublish(item.diagnostic)),
	);
	const suppressed = $derived(
		items.filter(
			(item) =>
				item.diagnostic.level === "error" &&
				item.diagnostic.suppression !== undefined,
		),
	);

	/** Applies a quick fix of a blocker as one undo step and tells what it did. */
	function fix(item: DiagnosticItem, id: string): void {
		const status = (quickFixes as QuickFixes).apply(
			{ ytext, registry, origin },
			item.diagnostic,
			id,
		);
		const label = (
			item.fixes.find((option) => option.id === id) as {
				label: string;
			}
		).label;
		announcement = fixOutcomeMessage(status, label);
	}

	function ignore(
		item: DiagnosticItem,
		action: IgnoreAction,
		reason: string | undefined,
	): void {
		const status = runAction(
			{ ytext, registry, origin },
			item.diagnostic,
			action,
			reason,
		);
		announcement = outcomeMessage(action, status, item.message);
	}
</script>

<Modal bind:open title={m.publish_title({ name: title })}>
	<div class="grid gap-2">
		{#if refusal !== undefined}
			<Alert kind="danger" role="alert">{refusal}</Alert>
		{/if}
		<P>{m.publish_intro()}</P>
		<HelpLink topic="publishing" subject={m.docs_subject_publishing()} />
		<Heading level={3}>{m.publish_blockers_heading()}</Heading>
		{#if blockers.length === 0}
			<P>{m.publish_blockers_none()}</P>
		{:else}
			<ul class="grid gap-2">
				{#each blockers as item (item.diagnostic.ruleId + item.diagnostic.anchor.offsets.start)}
					<li>
						<DiagnosticEntry
							diagnostic={item.diagnostic}
							message={item.message}
							availability={item.availability}
							{canEdit}
							fixes={item.fixes}
							onFix={(id) => fix(item, id)}
							onAction={(action, reason) => ignore(item, action, reason)}
							onGoTo={() => goTo(item)}
						/>
					</li>
				{/each}
			</ul>
		{/if}
		{#if suppressed.length > 0}
			<Details>
				{#snippet summary()}{m.publish_suppressed_summary({
						count: String(suppressed.length),
					})}{/snippet}
				<ul class="grid gap-2">
					{#each suppressed as item (item.diagnostic.ruleId + item.diagnostic.anchor.offsets.start)}
						<li>
							<DiagnosticEntry
								diagnostic={item.diagnostic}
								message={item.message}
								availability={item.availability}
								{canEdit}
								onAction={(action, reason) => ignore(item, action, reason)}
								onGoTo={() => goTo(item)}
							/>
						</li>
					{/each}
				</ul>
			</Details>
		{/if}
		<P>{m.publish_public_note()}</P>
		{#if hasInternal}<P>{m.publish_internal_note()}</P>{/if}
		<P>
			{indexing === "index"
				? m.publish_indexing_index()
				: m.publish_indexing_noindex()}
		</P>
		{#if canChangeIndexing}
			<P>
				{m.publish_indexing_change()}
				<a href="#search-engines" onclick={() => (open = false)}>
					{m.publish_indexing_link()}
				</a>
			</P>
		{/if}
		<p class="sr-only" role="status" aria-live="polite">{announcement}</p>
	</div>
	{#snippet footer()}
		<Button type="button" color="secondary" onclick={() => (open = false)}>
			{m.publish_close()}
		</Button>
		<Form
			form={publish.preflight(ProtocolAction)}
			enhance={async (form) => {
				// The refusal stays in the dialog: the default callback would show the error page.
				refusal = undefined;
				try {
					await form.submit();
				} catch (caught) {
					refusal = failureText(caught);
				}
			}}
		>
			<input {...publish.fields.protocolId.as("hidden", protocolId)} />
			<input {...publish.fields.version.as("hidden", String(version))} />
			<Button
				type="submit"
				disabled={blockers.length > 0 || publish.pending > 0}
			>
				{publish.pending > 0 ? m.publish_pending() : m.publish_confirm()}
			</Button>
		</Form>
	{/snippet}
</Modal>
