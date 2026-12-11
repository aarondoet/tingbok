<!--
	One diagnostic with its actions (SPEC §7.8): the message first, the level as icon and text, the rule
	ID only under "Details". A suppressible diagnostic offers "Ignore this instance" (an error asks for a
	reason first and then reads "Ignore and allow publishing"), "Ignore in this agenda item" and, in a
	raw-text body, "Ignore in this block"; a suppressed one is dimmed with "Ignored: <reason>" and offers
	"Remove ignore"; a critical one says that it cannot be ignored. "Go to text" is always offered. The
	actions appear only for those who may edit the protocol. The buttons' names contain the message.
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
		info: () => m.diagnostic_level_info(),
		warn: () => m.diagnostic_level_warn(),
		error: () => m.diagnostic_level_error(),
		critical: () => m.diagnostic_level_critical(),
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
	class="diagnostic-entry"
	class:ignored={suppressed}
	bind:this={entry}
	role="group"
	tabindex="-1"
	aria-label={m.diagnostic_entry_label({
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
	{#if suppressed}
		<p class="diagnostic-ignored">
			{reasonText === undefined || reasonText === ""
				? m.diagnostic_ignored()
				: m.diagnostic_ignored_reason({ reason: reasonText })}
		</p>
	{/if}
	{#if critical}
		<p class="diagnostic-critical">{m.diagnostic_critical_notice()}</p>
	{/if}
	{#if reasonField_}
		<div class="diagnostic-reason">
			<label for="{uid}-reason">{m.diagnostic_reason_label()}</label>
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
				{m.diagnostic_reason_counter({ count: length, max: REASON_LIMIT })}
			</span>
		</div>
	{/if}
	<div class="diagnostic-actions">
		{#if ignoreOffered && availability.instance}
			<Button
				type="button"
				color="secondary"
				aria-label={availability.reasonRequired
					? m.diagnostic_ignore_allow_named({ message })
					: m.diagnostic_ignore_instance_named({ message })}
				onclick={() => run("instance")}
			>
				{availability.reasonRequired
					? m.diagnostic_ignore_allow()
					: m.diagnostic_ignore_instance()}
			</Button>
		{/if}
		{#if ignoreOffered && availability.agendaItem}
			<Button
				type="button"
				color="secondary"
				aria-label={m.diagnostic_ignore_agenda_item_named({ message })}
				onclick={() => run("agenda-item")}
			>
				{m.diagnostic_ignore_agenda_item()}
			</Button>
		{/if}
		{#if ignoreOffered && availability.block}
			<Button
				type="button"
				color="secondary"
				aria-label={m.diagnostic_ignore_block_named({ message })}
				onclick={() => run("block")}
			>
				{m.diagnostic_ignore_block()}
			</Button>
		{/if}
		{#if canEdit && availability.remove}
			<Button
				type="button"
				color="secondary"
				aria-label={m.diagnostic_remove_ignore_named({ message })}
				onclick={() => run("remove")}
			>
				{m.diagnostic_remove_ignore()}
			</Button>
		{/if}
		<Button
			type="button"
			color="secondary"
			aria-label={m.diagnostic_go_to_text_named({ message })}
			onclick={onGoTo}
		>
			{m.diagnostic_go_to_text()}
		</Button>
		{#if critical}
			<A
				href={ruleHelpHref(diagnostic.ruleId)}
				aria-label={m.diagnostic_help_link_named({ message })}
			>
				{m.diagnostic_help_link()}
			</A>
		{/if}
	</div>
	<details class="diagnostic-details">
		<summary>{m.diagnostic_details()}</summary>
		<p class="diagnostic-rule">
			{m.diagnostic_rule({ ruleId: diagnostic.ruleId })}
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
