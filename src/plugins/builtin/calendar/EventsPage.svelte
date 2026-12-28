<!--
	The events that concern the user: those they are invited to, with their answer, and those they created, with the
	answers of the others; below them the form for a new event. Needs JavaScript (remote calls).
-->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import {
		Alert,
		Field,
		Heading,
		NoScriptNotice,
		P,
		Select,
		Spinner,
	} from "@tingbok/plugin-sdk/ui";
	import { onMount } from "svelte";
	import AttendeeList from "./AttendeeList.svelte";
	import { errorText } from "./errors.ts";
	import EventForm from "./EventForm.svelte";
	import EventRow from "./EventRow.svelte";
	import { m } from "./i18n.gen.js";
	import { replyText } from "./replies.ts";
	import type { AttendeeReply } from "./types.ts";

	const actions = usePluginActions("builtin:calendar");
	type Lists = Awaited<ReturnType<typeof actions.invitations>>;

	let lists = $state<Lists>();
	let failed = $state(false);
	let failure = $state("");
	let announcement = $state("");
	let busy = $state(false);

	async function load(): Promise<void> {
		try {
			lists = await actions.invitations({});
			failed = false;
		} catch {
			failed = true;
		}
	}
	onMount(load);

	async function answer(id: string, reply: AttendeeReply): Promise<void> {
		failure = "";
		announcement = "";
		busy = true;
		try {
			await actions.reply({ id, reply });
			announcement = m.reply_saved();
		} catch (error) {
			failure = errorText(error);
		}
		// Also after a refusal: the event may be over or gone.
		await load();
		busy = false;
	}
</script>

<div class="flex max-w-3xl flex-col gap-6">
	<Heading level={1}>{m.events_page_title()}</Heading>
	<NoScriptNotice />
	<p role="status" aria-live="polite" class="text-sm">{announcement}</p>
	{#if failure !== ""}
		<Alert kind="danger">{failure}</Alert>
	{/if}
	{#if failed}
		<Alert kind="danger">{m.events_load_failed()}</Alert>
	{/if}
	{#if lists}
		<section class="flex flex-col gap-3">
			<Heading level={2}>{m.events_invited()}</Heading>
			{#if lists.invited.length === 0}
				<P>{m.events_invited_none()}</P>
			{:else}
				<ul class="flex flex-col gap-4">
					{#each lists.invited as event (event.id)}
						<li class="flex flex-col gap-2 border-b border-border pb-4">
							<div class="flex flex-wrap items-center gap-2">
								<EventRow {event} />
							</div>
							{#if event.location !== undefined}
								<P>{m.mail_where({ location: event.location })}</P>
							{/if}
							<Field label={m.reply_label({ title: event.title })}>
								<Select
									value={event.reply ?? ""}
									disabled={busy}
									onchange={(change) =>
										answer(
											event.id,
											change.currentTarget.value as AttendeeReply,
										)}
								>
									{#if event.reply === undefined}
										<option value="" disabled>{replyText(undefined)}</option>
									{/if}
									<option value="accepted">{m.reply_accept()}</option>
									<option value="tentative">{m.reply_maybe()}</option>
									<option value="declined">{m.reply_decline()}</option>
								</Select>
							</Field>
							<AttendeeList title={event.title} attendees={event.attendees} />
						</li>
					{/each}
				</ul>
			{/if}
		</section>
		<section class="flex flex-col gap-3">
			<Heading level={2}>{m.events_created()}</Heading>
			{#if lists.created.length === 0}
				<P>{m.events_created_none()}</P>
			{:else}
				<ul class="flex flex-col gap-4">
					{#each lists.created as event (event.sourceKey)}
						<li class="flex flex-col gap-2 border-b border-border pb-4">
							<div class="flex flex-wrap items-center gap-2">
								<EventRow event={{ ...event, id: event.sourceKey }} />
							</div>
							{#if event.location !== undefined}
								<P>{m.mail_where({ location: event.location })}</P>
							{/if}
							<P>
								{event.calendarName === undefined
									? m.events_calendar_gone()
									: m.events_in_calendar({ calendar: event.calendarName })}
							</P>
							{#if event.attendees.length > 0}
								<AttendeeList title={event.title} attendees={event.attendees} />
							{/if}
						</li>
					{/each}
				</ul>
			{/if}
		</section>
	{:else if !failed}
		<Spinner label={m.events_loading()} />
	{/if}
	<section class="flex flex-col gap-3">
		<Heading level={2}>{m.events_new()}</Heading>
		<EventForm oncreated={load} />
	</section>
</div>
