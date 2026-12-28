<!--
	Which dates of a series a change is about: one, that one and all following, or the whole series, and which date. The
	dates are those to come, named by the start the rule gives them.
-->
<script lang="ts">
	import { Temporal } from "@tingbok/plugin-sdk/time";
	import { Field, Select } from "@tingbok/plugin-sdk/ui";
	import { m } from "./i18n.gen.js";
	import type { CalendarEventScope } from "./types.ts";

	let {
		scope = $bindable(),
		at = $bindable(),
		dates,
		disabled = false,
		onchange,
	}: {
		scope: CalendarEventScope;
		at: string;
		dates: { at: string; start: string }[];
		disabled?: boolean;
		onchange?: () => void;
	} = $props();

	const dateText = (start: string) =>
		start.includes("T")
			? m.series_date_option({ when: Temporal.PlainDateTime.from(start) })
			: m.series_day_option({ day: Temporal.PlainDate.from(start) });
</script>

<Field label={m.series_scope()}>
	<Select bind:value={scope} {disabled} {onchange}>
		<option value="this">{m.series_scope_this()}</option>
		<option value="following">{m.series_scope_following()}</option>
		<option value="all">{m.series_scope_all()}</option>
	</Select>
</Field>
{#if scope !== "all"}
	<Field label={m.series_date()}>
		<Select bind:value={at} {disabled} {onchange}>
			<!-- v8 ignore start -- the fallback the compiler adds to each option: every date has the start its rule gives -->
			{#each dates as date (date.at)}
				<option value={date.at}>{dateText(date.start)}</option>
			{/each}
			<!-- v8 ignore stop -->
		</Select>
	</Field>
{/if}
