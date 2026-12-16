<!--
	"My upcoming": the signed-in user's events of the next fourteen days, from the calendars they chose to show (their
	own and the shared ones that are pulled). It is a personal surface: a private calendar is shown to its owner here,
	and nowhere inside a protocol. Mounted on the dashboard.
-->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { Alert, Card, Heading, P, Spinner } from "@tingbok/plugin-sdk/ui";
	import { onMount } from "svelte";
	import EventList from "./EventList.svelte";
	import type { EventItem } from "./EventRow.svelte";
	import { m } from "./i18n.gen.js";

	/** One occurrence as the action answers it. */
	type Occurrence = {
		id: string;
		title: string;
		start: string;
		end?: string;
		allDay: boolean;
		calendar: { name: string; scope: "user" | "shared" };
		flagged: boolean;
	};

	const actions = usePluginActions("builtin:calendar");

	let events = $state<EventItem[]>([]);
	let loading = $state(true);
	let failed = $state(false);

	onMount(async () => {
		try {
			const items = (await actions.events({ days: 14 })) as Occurrence[];
			events = items.map((item) => ({
				id: item.id,
				title: item.title,
				start: item.start,
				...(item.end === undefined ? {} : { end: item.end }),
				allDay: item.allDay,
				calendar: item.calendar,
				flagged: item.flagged,
			}));
		} catch {
			failed = true;
		} finally {
			loading = false;
		}
	});
</script>

<Card>
	<Heading level={2}>{m.upcoming_title()}</Heading>
	<P>{m.upcoming_intro()}</P>
	{#if loading}
		<Spinner label={m.upcoming_loading()} />
	{:else if failed}
		<Alert kind="danger">{m.load_failed()}</Alert>
	{:else}
		<EventList {events} />
	{/if}
</Card>
