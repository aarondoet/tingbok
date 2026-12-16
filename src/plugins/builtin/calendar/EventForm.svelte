<!--
	Creates an event in a calendar the user may write to. The title is required; the start is a date (all day) or
	a date and time, written as text in the form the hint shows. The result is announced in a live region, and a
	failure is named in an alert with the reason. Needs JavaScript (the action is a remote call).
-->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import {
		Alert,
		Button,
		Checkbox,
		Field,
		Input,
	} from "@tingbok/plugin-sdk/ui";
	import { m } from "./i18n.gen.js";
	import CalendarPicker from "./CalendarPicker.svelte";
	import { errorText } from "./errors.ts";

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
	let title = $state("");
	let allDay = $state(false);
	let start = $state("");
	let end = $state("");
	let location = $state("");
	let description = $state("");
	let titleError = $state("");
	let failure = $state("");
	let announcement = $state("");
	let busy = $state(false);

	async function submit(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		titleError = "";
		failure = "";
		announcement = "";
		if (title.trim() === "") {
			titleError = m.form_title_required();
			return;
		}
		busy = true;
		try {
			const input = {
				calendarId,
				title: title.trim(),
				start: start.trim(),
				...(end.trim() === "" ? {} : { end: end.trim() }),
				allDay,
				...(location.trim() === "" ? {} : { location: location.trim() }),
				...(description.trim() === ""
					? {}
					: { description: description.trim() }),
			};
			const created = shared
				? await actions.createSharedEvent(input)
				: await actions.createEvent(input);
			announcement = m.form_created();
			title = "";
			start = "";
			end = "";
			location = "";
			description = "";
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
	<Field label={m.form_title()} error={titleError}>
		<Input bind:value={title} required />
	</Field>
	<Checkbox bind:checked={allDay}>{m.form_all_day()}</Checkbox>
	<Field label={m.form_start()} hint={m.form_start_hint()}>
		<Input bind:value={start} required />
	</Field>
	<Field label={m.form_end()}>
		<Input bind:value={end} />
	</Field>
	<Field label={m.form_location()}>
		<Input bind:value={location} />
	</Field>
	<Field label={m.form_description()}>
		<Input bind:value={description} />
	</Field>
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
