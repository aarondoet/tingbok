<!--
	One event of a list: its title, its times (or its days) and the calendar it is written to, as text. Consumers
	that list events with `EventList` may give their own row component instead.
-->
<script module lang="ts">
	/** One event as a list shows it. Times are wall-clock text in the reader's time zone. */
	export type EventItem = {
		id: string;
		title: string;
		start: string;
		end?: string;
		allDay: boolean;
		calendar?: { name: string; scope: "user" | "shared" };
		/** Changed in the calendar and overwritten by the app. */
		flagged?: boolean;
	};
</script>

<script lang="ts">
	import { Badge } from "@tingbok/plugin-sdk/ui";
	import { Temporal } from "@tingbok/plugin-sdk/time";
	import { m } from "./i18n.gen.js";

	let { event }: { event: EventItem } = $props();

	const dayOf = (text: string) => Temporal.PlainDate.from(text);
	const timeOf = (text: string) => Temporal.PlainDateTime.from(text);
</script>

<span class="font-medium">{event.title}</span>
<span class="text-sm">
	{#if event.allDay && event.end !== undefined && event.end !== event.start}
		{m.event_all_days({ first: dayOf(event.start), last: dayOf(event.end) })}
	{:else if event.allDay}
		{m.event_all_day({ day: dayOf(event.start) })}
	{:else}
		{m.event_starts({
			when: timeOf(event.start),
		})}{#if event.end},
			{m.event_ends({ when: timeOf(event.end) })}{/if}
	{/if}
</span>
{#if event.calendar}
	<Badge>
		<!-- v8 ignore start -- generated fallbacks of interpolated names and values: the data is typed and loaded once, so the null path never runs -->
		{event.calendar.name} · {event.calendar.scope === "shared"
			? m.scope_shared()
			: m.scope_own()}
		<!-- v8 ignore stop -->
	</Badge>
{/if}
{#if event.flagged}
	<Badge>{m.event_flagged()}</Badge>
{/if}
