<!--
	The page a link in an invitation mail opens, without signing in: the event, who is invited, and the choice between
	accepting, maybe and declining. The answer of the link is chosen already, but it counts only when the form is sent,
	because mail programs open links to check them. The server renders the page and takes the form, so it works without
	JavaScript.
-->
<script lang="ts">
	import {
		A,
		Alert,
		Button,
		Field,
		Heading,
		P,
		Radio,
	} from "@tingbok/plugin-sdk/ui";
	import AttendeeList from "./AttendeeList.svelte";
	import { m } from "./i18n.gen.js";
	import { replyChoices } from "./replies.ts";
	import type { InvitationPageData } from "./types.ts";

	const {
		data,
	}: {
		data: {
			params: Record<string, string>;
			output?: InvitationPageData;
			notice?: string;
		};
	} = $props();

	const invitation = $derived(data.output);
	const chosen = $derived(data.params.reply ?? invitation?.reply);
</script>

<div class="flex max-w-prose flex-col gap-4">
	{#if invitation === undefined || invitation.state === "gone"}
		<Heading level={1}>{m.reply_page_title()}</Heading>
		<Alert kind="warning">{m.reply_page_gone()}</Alert>
	{:else}
		<Heading level={1}>{invitation.title}</Heading>
		{#if data.params.done !== undefined}
			<Alert kind="success">{m.reply_saved()}</Alert>
		{/if}
		<div class="flex flex-col gap-1">
			{#if invitation.when !== undefined}
				<P>{invitation.when}</P>
			{/if}
			{#if invitation.repeats !== undefined}
				<P>{m.series_repeats({ text: invitation.repeats })}</P>
			{/if}
			{#if invitation.differing.length > 0}
				<P>{m.series_exceptions()}</P>
				<ul class="list-disc pl-5 text-sm">
					{#each invitation.differing as line (line)}
						<li>{line}</li>
					{/each}
				</ul>
			{/if}
			{#if invitation.location !== undefined}
				<P>{m.mail_where({ location: invitation.location })}</P>
			{/if}
			{#if invitation.url !== undefined}
				<P><A href={invitation.url} standalone>{invitation.url}</A></P>
			{/if}
			{#if invitation.description !== undefined}
				<p class="text-sm whitespace-pre-line">{invitation.description}</p>
			{/if}
		</div>
		<P>{m.reply_page_for({ name: invitation.name! })}</P>
		{#if invitation.state === "over"}
			<Alert kind="info">{m.reply_page_over()}</Alert>
		{:else}
			<form
				method="post"
				action="/api/v1/plugins/builtin/calendar/reply"
				class="flex flex-col gap-3"
			>
				<input type="hidden" name="token" value={data.params.token} />
				<Field label={m.reply_page_question()} group>
					<div class="flex flex-wrap gap-4">
						{#each replyChoices() as { value, label } (value)}
							<Radio name="reply" {value} group={chosen} required>
								{label}
							</Radio>
						{/each}
					</div>
				</Field>
				<div>
					<Button type="submit" color="primary">{m.reply_page_submit()}</Button>
				</div>
			</form>
		{/if}
		<section class="flex flex-col gap-2">
			<Heading level={2}>{m.reply_page_attendees()}</Heading>
			<AttendeeList
				title={invitation.title!}
				attendees={invitation.attendees}
			/>
		</section>
	{/if}
</div>
