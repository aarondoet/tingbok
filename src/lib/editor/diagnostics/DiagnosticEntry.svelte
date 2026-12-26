<!--
	One diagnostic with its actions (SPEC §7.8): the message first, the level as icon and text, the rule
	ID only under "Details". A suppressible diagnostic offers "Ignore this instance" (an error asks for a
	reason first and then reads "Ignore and allow publishing"), "Ignore in this agenda item" and, in a
	raw-text body, "Ignore in this block"; a suppressed one is dimmed with "Ignored: <reason>" and offers
	"Remove ignore"; a critical one says that it cannot be ignored. "Go to text" is always offered. The
	quick fixes come first, directly below the message, for every level and for suppressed diagnostics.
	The actions appear only for those who may edit the protocol. The buttons' names contain the message.
-->
<script lang="ts">
	import type { Diagnostic } from "@tingbok/plugin-sdk";
	import { A, Button } from "@tingbok/plugin-sdk/ui";
	import { m } from "#lib/i18n/generated/messages.js";
	import { REASON_LIMIT } from "#lib/syntax/suppression.ts";
	import { ruleHelpHref } from "./help.ts";
	import type { IgnoreAction, IgnoreAvailability } from "./ignore.ts";

	type Props = {
		diagnostic: Pick<Diagnostic, "ruleId" | "level" | "suppression">;
		/** The message in the reader's language. */
		message: string;
		availability: IgnoreAvailability;
		/** The user may edit the protocol and it is editable: the actions are shown. */
		canEdit: boolean;
		/** Runs an action; the host applies the edit and reports the result. */
		onAction: (action: IgnoreAction, reason: string | undefined) => void;
		onGoTo: () => void;
		/** The quick fixes of the diagnostic, in rank order. */
		fixes?: readonly { id: string; label: string }[];
		/** Applies the quick fix with this identifier. */
		onFix?: (id: string) => void;
		/** The element that gets the focus first, for a host that moves focus into the entry. */
		entry?: HTMLElement;
	};

	let {
		diagnostic,
		message,
		availability,
		canEdit,
		onAction,
		onGoTo,
		fixes = [],
		onFix,
		entry = $bindable(),
	}: Props = $props();

	const uid = $props.id();
	let reason = $state("");
	let reasonField: HTMLInputElement | undefined = $state();
	const length = $derived([...reason].length);
	const suppressed = $derived(diagnostic.suppression !== undefined);
	const critical = $derived(diagnostic.level === "critical");
	const ignoreOffered = $derived(
		canEdit &&
			(availability.instance || availability.agendaItem || availability.block),
	);
	const reasonField_ = $derived(ignoreOffered && availability.reasonRequired);
	const reasonText = $derived(diagnostic.suppression?.reason);

	const LEVEL = {
		info: () => m.lintentry_level_info(),
		warn: () => m.lintentry_level_warn(),
		error: () => m.lintentry_level_error(),
		critical: () => m.lintentry_level_critical(),
	} as const;
	/** The glyph of a level; the level's text is always written next to it. */
	const GLYPH = { info: "ⓘ", warn: "▲", error: "✖", critical: "‼" } as const;

	/** Runs an action; an error without a valid reason moves to the reason field instead. */
	function run(action: IgnoreAction): void {
		if (action !== "remove" && availability.reasonRequired) {
			if (reason.trim() === "" || length > REASON_LIMIT) {
				reasonField?.focus();
				onAction(action, reason);
				return;
			}
		}
		onAction(action, action === "remove" ? undefined : reason);
	}
</script>

<div
	class={["diagnostic-entry", { ignored: suppressed }]}
	bind:this={entry}
	role="group"
	tabindex="-1"
	aria-label={m.lintentry_entry_label({
		level: LEVEL[diagnostic.level](),
		message,
	})}
	data-level={diagnostic.level}
	data-suppressed={suppressed ? "true" : undefined}
>
	<p class="diagnostic-message">
		<span class="diagnostic-level">
			<span aria-hidden="true">{GLYPH[diagnostic.level]}</span>
			{LEVEL[diagnostic.level]()}
		</span>: {message}
	</p>
	{#if canEdit && fixes.length > 0}
		<ul class="diagnostic-fixes" aria-label={m.lintentry_fixes_label()}>
			{#each fixes as fix (fix.id)}
				<li>
					<Button
						type="button"
						color="primary"
						aria-label={m.lintentry_fix_named({ label: fix.label, message })}
						onclick={() => onFix?.(fix.id)}
					>
						{fix.label}
					</Button>
				</li>
			{/each}
		</ul>
	{/if}
	{#if suppressed}
		<p class="diagnostic-ignored">
			{reasonText === undefined || reasonText === ""
				? m.lintentry_ignored()
				: m.lintentry_ignored_reason({ reason: reasonText })}
		</p>
	{/if}
	{#if critical}
		<p class="diagnostic-critical">{m.lintentry_critical_notice()}</p>
	{/if}
	{#if reasonField_}
		<div class="diagnostic-reason">
			<label for="{uid}-reason">{m.lintentry_reason_label()}</label>
			<input
				id="{uid}-reason"
				bind:this={reasonField}
				bind:value={reason}
				type="text"
				autocomplete="off"
				aria-describedby="{uid}-count"
				aria-invalid={length > REASON_LIMIT ? "true" : undefined}
			/>
			<span id="{uid}-count" class="diagnostic-count">
				{m.lintentry_reason_counter({ count: length, max: REASON_LIMIT })}
			</span>
		</div>
	{/if}
	<div class="diagnostic-actions">
		{#if ignoreOffered && availability.instance}
			<Button
				type="button"
				color="secondary"
				aria-label={availability.reasonRequired
					? m.lintentry_ignore_allow_named({ message })
					: m.lintentry_ignore_instance_named({ message })}
				onclick={() => run("instance")}
			>
				{availability.reasonRequired
					? m.lintentry_ignore_allow()
					: m.lintentry_ignore_instance()}
			</Button>
		{/if}
		{#if ignoreOffered && availability.agendaItem}
			<Button
				type="button"
				color="secondary"
				aria-label={m.lintentry_ignore_agenda_item_named({ message })}
				onclick={() => run("agenda-item")}
			>
				{m.lintentry_ignore_agenda_item()}
			</Button>
		{/if}
		{#if ignoreOffered && availability.block}
			<Button
				type="button"
				color="secondary"
				aria-label={m.lintentry_ignore_block_named({ message })}
				onclick={() => run("block")}
			>
				{m.lintentry_ignore_block()}
			</Button>
		{/if}
		{#if canEdit && availability.remove}
			<Button
				type="button"
				color="secondary"
				aria-label={m.lintentry_remove_ignore_named({ message })}
				onclick={() => run("remove")}
			>
				{m.lintentry_remove_ignore()}
			</Button>
		{/if}
		<Button
			type="button"
			color="secondary"
			aria-label={m.lintentry_go_to_text_named({ message })}
			onclick={onGoTo}
		>
			{m.lintentry_go_to_text()}
		</Button>
		{#if critical}
			<A
				standalone
				href={ruleHelpHref(diagnostic.ruleId)}
				aria-label={m.lintentry_help_link_named({ message })}
			>
				{m.lintentry_help_link()}
			</A>
		{/if}
	</div>
	<details class="diagnostic-details">
		<summary>{m.lintentry_details()}</summary>
		<p class="diagnostic-rule">
			{m.lintentry_rule({ ruleId: diagnostic.ruleId })}
		</p>
	</details>
</div>

<style>
	.diagnostic-entry {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		font-size: 0.875rem;
	}

	.diagnostic-entry.ignored .diagnostic-message {
		opacity: 0.75;
	}

	.diagnostic-message,
	.diagnostic-ignored,
	.diagnostic-critical,
	.diagnostic-rule {
		margin: 0;
		overflow-wrap: anywhere;
	}

	.diagnostic-level {
		font-weight: 600;
	}

	.diagnostic-ignored {
		font-style: italic;
	}

	.diagnostic-critical {
		font-weight: 600;
	}

	.diagnostic-reason {
		display: flex;
		flex-direction: column;
		gap: 0.125rem;
	}

	.diagnostic-reason input {
		min-height: 28px;
		padding: 0.125rem 0.375rem;
		border: 1px solid var(--color-border);
		border-radius: 0.25rem;
		background: var(--color-surface);
		color: var(--color-fg);
	}

	.diagnostic-count {
		color: var(--color-muted);
	}

	.diagnostic-fixes {
		display: flex;
		flex-wrap: wrap;
		gap: 0.25rem;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.diagnostic-actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.25rem;
	}

	.diagnostic-details summary {
		cursor: pointer;
		min-height: 24px;
	}

	@media (pointer: coarse) {
		.diagnostic-reason input,
		.diagnostic-details summary {
			min-height: 44px;
		}
	}
</style>
