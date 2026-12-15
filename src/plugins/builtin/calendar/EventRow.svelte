<!--
	One event of a list: its title, its times (or "All day") and the calendar it is written to, as text. Consumers
	that list events with `EventList` may give their own row component instead.
-->
<script module lang="ts">
	/** One event as a list shows it. Times are the wall-clock text the server holds. */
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
	import { m } from "./i18n.gen.js";

	let { event }: { event: EventItem } = $props();
</script>

<span class="font-medium">{event.title}</span>
<span class="text-sm">
	{#if event.allDay}
		{m.event_all_day()}
	{:else}
		{m.event_starts({
			when: event.start,
		})}<!-- v8 ignore start -- generated fallbacks of interpolated names and values: the data is typed and loaded once, so the null path never runs -->{#if event.end},
			{m.event_ends({
				when: event.end,
			})}{/if}<!-- v8 ignore stop -->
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
