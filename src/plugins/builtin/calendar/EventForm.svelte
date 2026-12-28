<!--
	Creates an event in a calendar the user may write to, or a series of them (`EventFields`). The result is announced in
	a live region, and a failure is named in an alert with the reason. Needs JavaScript (the action is a remote call).
-->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { Alert, Button } from "@tingbok/plugin-sdk/ui";
	import { m } from "./i18n.gen.js";
	import CalendarPicker from "./CalendarPicker.svelte";
	import { errorText } from "./errors.ts";
	import EventFields from "./EventFields.svelte";

	let {
		oncreated,
		shared = false,
	}: {
		oncreated?: (href: string) => void;
		/** Creates in a shared calendar (the block's "Add event"); otherwise in the user's writable calendars. */
		shared?: boolean;
	} = $props();

	const actions = usePluginActions("builtin:calendar");

	let calendarId = $state("");
	let failure = $state("");
	let announcement = $state("");
	let busy = $state(false);
	let fields = $state<ReturnType<typeof EventFields>>();
	/** Counts the created events: the fields start again for each. */
	let round = $state(0);

	async function submit(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		failure = "";
		announcement = "";
		const typed = fields!.read();
		if (typed === undefined) return;
		busy = true;
		try {
			const input = { calendarId, ...typed };
			const created = shared
				? await actions.createSharedEvent(input)
				: await actions.createEvent(input);
			announcement = m.form_created();
			round += 1;
			oncreated?.(created.href);
		} catch (error) {
			failure = errorText(error);
		} finally {
			busy = false;
		}
	}
</script>

<form class="flex flex-col gap-4" onsubmit={submit} novalidate>
	<CalendarPicker bind:value={calendarId} writable {shared} />
	{#key round}
		<EventFields bind:this={fields} />
	{/key}
	{#if failure !== ""}
		<Alert kind="danger">{failure}</Alert>
	{/if}
	<p role="status" aria-live="polite" class="text-sm">{announcement}</p>
	<div>
		<Button type="submit" color="primary" disabled={busy || calendarId === ""}>
			{m.form_submit()}
		</Button>
	</div>
</form>
