<!--
	Asks before an event the user created is called off: for a series which dates (`DatesChoice`). The page loads the
	dates before it opens the dialog, and cancels after it.
-->
<script lang="ts">
	import { ConfirmDialog } from "@tingbok/plugin-sdk/ui";
	import { untrack } from "svelte";
	import DatesChoice from "./DatesChoice.svelte";
	import { m } from "./i18n.gen.js";
	import type { CalendarEventScope } from "./types.ts";

	const {
		title,
		dates,
		onconfirm,
		onabort,
	}: {
		title: string;
		/** The next dates of a series; empty for an event that does not repeat. */
		dates: { at: string; start: string }[];
		onconfirm: (selection: { scope: CalendarEventScope; at?: string }) => void;
		onabort: () => void;
	} = $props();

	const series = untrack(() => dates.length > 0);
	// The smallest step is offered first.
	let scope = $state<CalendarEventScope>(series ? "this" : "all");
	let at = $state(untrack(() => dates[0]?.at ?? ""));
</script>

<ConfirmDialog
	title={m.series_cancel_title({ title })}
	confirmLabel={m.series_cancel()}
	danger
	onconfirm={() => onconfirm({ scope, ...(scope === "all" ? {} : { at }) })}
	{onabort}
>
	<div class="flex flex-col gap-4">
		{#if series}
			<DatesChoice bind:scope bind:at {dates} />
		{/if}
		<p>{m.series_cancel_effect()}</p>
	</div>
</ConfirmDialog>
