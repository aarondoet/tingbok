<!--
	The Insert menu and the slash palette of the visual editor: a menu of the block kinds that can be
	inserted, grouped by the plugin that owns them. Arrow keys, Home and End move between the entries,
	Enter chooses one, Escape closes the menu. An entry that may not be inserted inside an internal part
	is disabled and names the reason below the menu.
-->
<script lang="ts">
	import { onMount } from "svelte";
	import { Icon } from "@tingbok/plugin-sdk/ui";
	import { m } from "#lib/i18n/generated/messages.js";
	import type { SyntaxRegistry } from "#lib/syntax/registry.ts";
	import { type InsertEntry, entryLabel, insertAllowed } from "./inserts.ts";

	type Props = {
		entries: readonly InsertEntry[];
		registry: SyntaxRegistry;
		/** Whether the insertion point is inside an internal part. */
		insideInternal: boolean;
		/** The accessible name of the menu. */
		label: string;
		onPick: (entry: InsertEntry) => void;
		onClose: () => void;
	};

	let { entries, registry, insideInternal, label, onPick, onClose }: Props =
		$props();

	const uid = $props.id();
	const reasonId = `${uid}-reason`;
	let menu: HTMLElement | undefined = $state();

	/** The entries grouped by plugin, in the order they come in. */
	const groups = $derived.by(() => {
		const grouped: { pluginId: string; items: InsertEntry[] }[] = [];
		for (const entry of entries) {
			const existing = grouped.find(
				(group) => group.pluginId === entry.pluginId,
			);
			if (existing === undefined) {
				grouped.push({ pluginId: entry.pluginId, items: [entry] });
			} else {
				existing.items.push(entry);
			}
		}
		return grouped;
	});

	const anyDisabled = $derived(
		insideInternal &&
			entries.some((entry) => !insertAllowed(entry, registry, true)),
	);

	/** The items of the menu, in document order of the buttons. */
	function items(): HTMLButtonElement[] {
		// The menu is bound before any key or the mount focus reaches this function.
		return Array.from(
			(menu as HTMLElement).querySelectorAll<HTMLButtonElement>(
				'[role="menuitem"]',
			),
		);
	}

	function move(step: number | "first" | "last", from: EventTarget | null) {
		const all = items();
		const at = all.indexOf(from as HTMLButtonElement);
		const target =
			step === "first"
				? 0
				: step === "last"
					? all.length - 1
					: (at + step + all.length) % all.length;
		all[target]?.focus();
	}

	function onKeydown(event: KeyboardEvent) {
		if (event.key === "ArrowDown") {
			event.preventDefault();
			move(1, event.target);
		} else if (event.key === "ArrowUp") {
			event.preventDefault();
			move(-1, event.target);
		} else if (event.key === "Home") {
			event.preventDefault();
			move("first", event.target);
		} else if (event.key === "End") {
			event.preventDefault();
			move("last", event.target);
		} else if (event.key === "Escape") {
			event.preventDefault();
			onClose();
		}
	}

	function choose(entry: InsertEntry) {
		if (insertAllowed(entry, registry, insideInternal)) {
			onPick(entry);
		}
	}

	onMount(() => {
		items()[0]?.focus();
	});
</script>

<div
	class="visual-menu"
	role="menu"
	aria-label={label}
	tabindex="-1"
	bind:this={menu}
	onkeydown={onKeydown}
>
	{#each groups as group (group.pluginId)}
		<div role="group" aria-label={group.pluginId} class="visual-menu-group">
			{#each group.items as entry (entry.id)}
				{const allowed = $derived(
					insertAllowed(entry, registry, insideInternal),
				)}
				<button
					type="button"
					role="menuitem"
					class="visual-menu-item"
					aria-disabled={allowed ? undefined : "true"}
					aria-describedby={allowed ? undefined : reasonId}
					onclick={() => choose(entry)}
				>
					<!-- Every entry keeps the icon's place, so the labels stand in one column. -->
					<span class="visual-menu-icon">
						{#if entry.icon}<Icon name={entry.icon} />{/if}
					</span>
					{entryLabel(entry)}
				</button>
			{/each}
		</div>
	{/each}
</div>
{#if anyDisabled}
	<p id={reasonId} class="visual-menu-reason">
		{m.visual_editor_insert_disabled()}
	</p>
{/if}

<style>
	.visual-menu {
		display: flex;
		flex-direction: column;
		gap: 0.125rem;
		min-width: 12rem;
		max-height: 20rem;
		overflow: auto;
		padding: 0.25rem;
		border: 1px solid var(--color-border);
		border-radius: 0.25rem;
		background: var(--color-surface);
		color: var(--color-fg);
	}

	.visual-menu-group {
		display: flex;
		flex-direction: column;
		gap: 0.125rem;
	}

	.visual-menu-item {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		min-height: 24px;
		padding: 0.125rem 0.5rem;
		border: 0;
		border-radius: 0.25rem;
		background: transparent;
		color: inherit;
		text-align: start;
		cursor: pointer;
	}

	.visual-menu-icon {
		width: 1rem;
		height: 1rem;
	}

	.visual-menu-item:focus-visible {
		outline: 2px solid var(--color-primary-600);
		outline-offset: 1px;
	}

	.visual-menu-item[aria-disabled="true"] {
		color: var(--color-muted);
		cursor: not-allowed;
		text-decoration: line-through;
	}

	.visual-menu-reason {
		color: var(--color-muted);
		font-size: 0.875rem;
	}

	@media (pointer: coarse) {
		.visual-menu-item {
			min-height: 44px;
		}
	}
</style>
