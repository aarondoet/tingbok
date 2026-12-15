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
		{m.event_starts({ when: event.start })}{#if event.end}, {m.event_ends({
				when: event.end,
			})}{/if}
	{/if}
</span>
{#if event.calendar}
	<Badge>
		{event.calendar.name} · {event.calendar.scope === "shared"
			? m.scope_shared()
			: m.scope_own()}
	</Badge>
{/if}
