<!--
	The signed-in user's sessions: every browser they are signed in on, with its system, address,
	start and expiry, and a form that signs them out everywhere else (confirmed with a dialog when
	JavaScript runs; a plain form post without it).
-->
<script lang="ts">
	import {
		Alert,
		Badge,
		Button,
		ConfirmDialog,
		Form,
		Heading,
		P,
		Table,
		TableBody,
		TableCaption,
		TableCell,
		TableHead,
		TableHeaderCell,
		TableRow,
	} from "@tingbok/plugin-sdk/ui";
	import { m } from "#lib/i18n/generated/messages.js";
	import { endOtherSessions, sessions } from "#lib/remote/session.remote.ts";
	import { EndOtherSessions } from "#lib/remote/session.schema.ts";

	type Session = Awaited<ReturnType<typeof sessions>>[number];

	const list = $derived(await sessions());
	const others = $derived(list.some((session) => !session.current));

	const browserOf = (session: Session): string =>
		session.browser
			? m.sessions_browser_on_system(session.browser)
			: (session.userAgent ?? m.sessions_browser_unknown());
</script>

<div class="flex flex-col gap-2">
	<Heading level={1}>{m.sessions_title()}</Heading>
	<P class="max-w-prose">{m.sessions_intro()}</P>
	{#if endOtherSessions.result}
		<Alert kind="success" role="status">
			{m.sessions_ended({ count: endOtherSessions.result.ended })}
		</Alert>
	{/if}
	<Table>
		<TableCaption class="sr-only">{m.sessions_caption()}</TableCaption>
		<TableHead>
			<TableRow>
				<TableHeaderCell>{m.sessions_column_browser()}</TableHeaderCell>
				<TableHeaderCell>{m.sessions_column_address()}</TableHeaderCell>
				<TableHeaderCell>{m.sessions_column_started()}</TableHeaderCell>
				<TableHeaderCell>{m.sessions_column_expires()}</TableHeaderCell>
			</TableRow>
		</TableHead>
		<TableBody>
			{#each list as session (session.id)}
				<TableRow>
					<TableCell>
						<span class="break-all">{browserOf(session)}</span>
						{#if session.current}
							<Badge color="primary">{m.sessions_current()}</Badge>
						{/if}
					</TableCell>
					<TableCell>
						{session.ipAddress ?? m.sessions_address_unknown()}
					</TableCell>
					<TableCell>{m.sessions_time({ at: session.startedAt })}</TableCell>
					<TableCell>{m.sessions_time({ at: session.expiresAt })}</TableCell>
				</TableRow>
			{/each}
		</TableBody>
	</Table>
	{#if others}
		<!-- The schema the server revalidates with also checks the form before it is sent. -->
		<Form form={endOtherSessions.preflight(EndOtherSessions)}>
			{#snippet confirmation({ confirm, abort })}
				<ConfirmDialog
					title={m.sessions_end_others_title()}
					confirmLabel={m.sessions_end_others()}
					danger
					onconfirm={confirm}
					onabort={abort}
				>
					{m.sessions_end_others_consequence()}
				</ConfirmDialog>
			{/snippet}
			<Button color="danger">{m.sessions_end_others()}</Button>
		</Form>
	{:else}
		<P>{m.sessions_none_other()}</P>
	{/if}
</div>
