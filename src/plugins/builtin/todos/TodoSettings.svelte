<!--
	The user's panel: the calendar the deadlines of their todos go to (with the calendar plugin), and why
	deadline events or reminders are off, when they are. Whether to get reminders is the generated form above.
-->
<script lang="ts">
	import { usePlugin, usePluginActions } from "@tingbok/plugin-sdk/client";
	import {
		Alert,
		Button,
		Checkbox,
		Heading,
		P,
		toast,
	} from "@tingbok/plugin-sdk/ui";
	import { onMount } from "svelte";
	import { m } from "./i18n.gen.js";

	const actions = usePluginActions("builtin:todos");
	const calendar = usePlugin("builtin:calendar");
	const calendarActions = usePluginActions("builtin:calendar");

	type Status = Awaited<ReturnType<typeof actions.status>>;

	let status = $state.raw<Status | undefined>();
	let kind = $state<string | undefined>();
	let enabled = $state(true);
	let calendarId = $state("");
	let failed = $state(false);

	onMount(async () => {
		try {
			const found = await actions.status({});
			if (found.calendar && found.people && calendar) {
				const choice = (await calendarActions.sourceKinds({})).find(
					(entry) => entry.pluginId === "builtin:todos",
				);
				if (choice) {
					kind = choice.key;
					enabled = choice.enabled;
					calendarId = choice.calendarId ?? "";
				}
			}
			status = found;
		} catch {
			failed = true;
		}
	});

	async function save(event: SubmitEvent) {
		event.preventDefault();
		try {
			await calendarActions.saveSourceKind({
				key: kind!,
				enabled,
				...(calendarId ? { calendarId } : {}),
			});
			toast(m.saved(), "success");
		} catch {
			toast(m.save_failed(), "error");
		}
	}
</script>

<section class="space-y-2" aria-labelledby="todo-settings-title">
	<Heading level={2} id="todo-settings-title">{m.settings_title()}</Heading>
	{#if failed}
		<Alert kind="danger">{m.failed()}</Alert>
	{:else if status === undefined}
		<P role="status">{m.loading()}</P>
	{:else if !status.people}
		<Alert kind="info">{m.assignees_off()}</Alert>
	{:else}
		{#if !status.mail}
			<Alert kind="info">{m.reminders_no_mail()}</Alert>
		{/if}
		{#if calendar && kind !== undefined}
			<form class="space-y-2" onsubmit={save}>
				<Checkbox bind:checked={enabled}>{m.deadline_show()}</Checkbox>
				<calendar.CalendarPicker bind:value={calendarId} />
				<Button type="submit">{m.deadline_save()}</Button>
			</form>
		{/if}
	{/if}
</section>
