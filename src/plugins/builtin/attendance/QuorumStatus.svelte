<!--
	The counts of a protocol at a time and whether the meeting type's quorum is met, in the attendance panel.
	The time starts at the current time on the meeting's day (empty on other days: the whole meeting) and can
	be changed. The badge's text carries the state; its colour only supports it. Needs JavaScript.
-->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { Temporal } from "@tingbok/plugin-sdk/time";
	import {
		Badge,
		Button,
		Field,
		Heading,
		TimePicker,
	} from "@tingbok/plugin-sdk/ui";
	import { untrack } from "svelte";
	import { m } from "./i18n.gen.js";

	const {
		protocolId,
		now,
		version,
	}: {
		protocolId: string;
		/** The wall-clock time on the meeting's day, from the server. */
		now?: string;
		/** Changes after every change of the attendance, so the counts are read again. */
		version: number;
	} = $props();

	const actions = usePluginActions("builtin:attendance");
	type Counted = Awaited<ReturnType<typeof actions.count>>;

	let at = $state(
		untrack(() =>
			now === undefined ? undefined : Temporal.PlainTime.from(now),
		),
	);
	let counted = $state<Counted | undefined>(undefined);
	let failed = $state(false);

	// The time, the protocol and the version are what the counts follow; the call itself is not tracked,
	// since the host's remote call keeps reactive state of its own.
	$effect(() => {
		const time = at?.toString({ smallestUnit: "minute" });
		const input = { protocolId, ...(time === undefined ? {} : { time }) };
		void version;
		untrack(() =>
			actions
				.count(input)
				.then((result) => {
					counted = result;
					failed = false;
				})
				.catch(() => {
					failed = true;
				}),
		);
	});
</script>

<section class="flex flex-col gap-2" aria-labelledby="attendance-count">
	<Heading level={3} id="attendance-count">{m.panel_count_title()}</Heading>
	<div class="flex flex-wrap items-end gap-2">
		<Field label={m.panel_count_at()} hint={m.panel_count_at_hint()}>
			<TimePicker bind:value={at} step={15} />
		</Field>
		{#if at !== undefined}
			<Button color="secondary" onclick={() => (at = undefined)}>
				{m.panel_count_whole()}
			</Button>
		{/if}
	</div>
	{#if failed}
		<p class="text-sm">{m.panel_failed()}</p>
	{:else if counted !== undefined}
		<ul class="text-sm">
			<li>{m.panel_count_members({ count: counted.count.members })}</li>
			{#if counted.count.represented > 0}
				<li>
					{m.panel_count_represented({ count: counted.count.represented })}
				</li>
			{/if}
			{#if counted.count.weight !== counted.count.members}
				<li>{m.panel_count_weight({ weight: counted.count.weight })}</li>
			{/if}
			{#if counted.count.guests > 0}
				<li>{m.panel_count_guests({ count: counted.count.guests })}</li>
			{/if}
		</ul>
		{#if counted.state !== undefined}
			<div class="flex flex-col gap-1" role="status" aria-live="polite">
				<div>
					{#if counted.state.status === "met"}
						<Badge color="success">{m.panel_quorate()}</Badge>
					{:else if counted.state.status === "not-met"}
						<Badge color="warning">{m.panel_not_quorate()}</Badge>
					{:else}
						<Badge>{m.panel_quorum_unknown()}</Badge>
					{/if}
				</div>
				{#if counted.state.heads !== undefined}
					<p class="text-sm">
						{m.panel_quorum_heads({ count: counted.state.heads })}
					</p>
				{/if}
				{#if counted.state.weight !== undefined}
					<p class="text-sm">
						{m.panel_quorum_weight({ weight: counted.state.weight })}
					</p>
				{/if}
			</div>
		{/if}
	{/if}
</section>
