<!--
	One attendee of a protocol: the name, its guest chip, and the arrival and departure times. Editors
	set the times and save them with a button; the remove button takes the person off the list. A reader
	who may not edit sees the times as text.
-->
<script lang="ts">
	import { untrack } from "svelte";
	import { Temporal } from "@tingbok/plugin-sdk/time";
	import { Badge, Button, Field, TimePicker } from "@tingbok/plugin-sdk/ui";
	import { m } from "./i18n.gen.js";
	import VoteRight from "./VoteRight.svelte";

	/** A time for display, or a dash when the entry gives none. */
	const shown = (time: string | undefined): string => time ?? "–";

	type Vote = { eligible: boolean; reason?: string };
	type Entry = {
		personId: string;
		displayName: string;
		kind: "member" | "guest" | "contact";
		from?: string;
		until?: string;
		weight?: number;
		/** Only where another plugin decided on the right to vote. */
		vote?: Vote;
		proxyFor?: { personId: string; displayName: string; vote?: Vote }[];
	};

	const {
		entry,
		canEdit,
		onsave,
		onremove,
	}: {
		entry: Entry;
		canEdit: boolean;
		/** Saves the times as clock texts; `null` clears one. */
		onsave: (from: string | null, until: string | null) => void;
		onremove: () => void;
	} = $props();

	const timeOf = (text: string | undefined) =>
		text === undefined ? undefined : Temporal.PlainTime.from(text);
	const textOf = (time: Temporal.PlainTime | undefined) =>
		time === undefined ? null : time.toString({ smallestUnit: "minute" });

	// The times the editor is changing; they start from the stored ones and are saved on request.
	let arrived = $state(timeOf(untrack(() => entry.from)));
	let left = $state(timeOf(untrack(() => entry.until)));
</script>

<div class="flex flex-col gap-2">
	<div class="flex flex-wrap items-center gap-2">
		<span class="font-medium">{entry.displayName}</span>
		{#if entry.kind === "guest"}
			<Badge>{m.panel_guest()}</Badge>
		{/if}
	</div>
	<VoteRight vote={entry.vote} />
	{#if entry.weight !== undefined}
		<p class="text-sm">{m.panel_entry_weight({ weight: entry.weight })}</p>
	{/if}
	{#if entry.proxyFor !== undefined}
		<p class="text-sm">
			{m.panel_entry_proxies({
				names: entry.proxyFor.map((proxy) => proxy.displayName),
			})}
		</p>
		{#each entry.proxyFor as proxy (proxy.personId)}
			<VoteRight vote={proxy.vote} name={proxy.displayName} />
		{/each}
	{/if}
	{#if canEdit}
		<div class="flex flex-wrap items-end gap-3">
			<Field label={m.panel_arrived()}>
				<TimePicker bind:value={arrived} step={15} />
			</Field>
			<Field label={m.panel_left()}>
				<TimePicker bind:value={left} step={15} />
			</Field>
			<Button
				color="secondary"
				aria-label={m.panel_save_times({ name: entry.displayName })}
				onclick={() => onsave(textOf(arrived), textOf(left))}
			>
				{m.panel_save_times_button()}
			</Button>
			<Button color="secondary" onclick={onremove}>
				{m.panel_remove({ name: entry.displayName })}
			</Button>
		</div>
	{:else}
		<p class="text-sm">
			{m.panel_arrived()}: {shown(entry.from)} · {m.panel_left()}: {shown(
				entry.until,
			)}
		</p>
	{/if}
</div>
