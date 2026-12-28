<!-- Who an event invites, by name, each with their answer as text. -->
<script lang="ts">
	import { Badge } from "@tingbok/plugin-sdk/ui";
	import { m } from "./i18n.gen.js";
	import { replyText } from "./replies.ts";
	import type { CalendarAttendee } from "./types.ts";

	const { title, attendees }: { title: string; attendees: CalendarAttendee[] } =
		$props();
</script>

<ul
	class="flex flex-col gap-1 text-sm"
	aria-label={m.attendees_label({ title })}
>
	{#each attendees as attendee (attendee.id)}
		<li class="flex flex-wrap items-center gap-2">
			<span>{attendee.name}</span>
			<Badge>{replyText(attendee.reply)}</Badge>
		</li>
	{/each}
</ul>
