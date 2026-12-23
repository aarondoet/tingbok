<!--
	The data export (admins): what an export holds, a button that requests one, and the latest exports with
	their state. A finished one is downloaded once, by a plain form post. Works without JavaScript.
-->
<script lang="ts">
	import {
		A,
		Alert,
		Badge,
		Button,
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
	import { resolve } from "$app/paths";
	import HelpLink from "#lib/docs/HelpLink.svelte";
	import { m } from "#lib/i18n/generated/messages.js";
	import {
		exportContents,
		instanceExports,
		requestInstanceExport,
	} from "#lib/remote/export.remote.ts";

	const contents = $derived(await exportContents());
	const list = $derived(await instanceExports());

	const states = {
		queued: { label: m.export_state_queued, color: "neutral" },
		running: { label: m.export_state_running, color: "neutral" },
		ready: { label: m.export_state_ready, color: "success" },
		downloading: { label: m.export_state_downloading, color: "neutral" },
		downloaded: { label: m.export_state_downloaded, color: "neutral" },
		expired: { label: m.export_state_expired, color: "warning" },
		failed: { label: m.export_state_failed, color: "danger" },
	} as const;
</script>

<div class="flex flex-wrap items-center justify-between gap-x-3">
	<Heading level={1}>{m.export_title()}</Heading>
	<HelpLink topic="dataExport" subject={m.export_title()} />
</div>
<P class="max-w-prose">{m.export_intro()}</P>
<P class="max-w-prose">{m.export_warning()}</P>

<Heading level={2}>{m.export_contents_heading()}</Heading>
<ul class="list-disc pl-6">
	{#each contents as entry (entry.key)}
		<li>{entry.label}</li>
	{/each}
</ul>

<Heading level={2}>{m.export_create_heading()}</Heading>
<P class="max-w-prose">{m.export_create_help()}</P>
{#if requestInstanceExport.result}
	<Alert
		kind={requestInstanceExport.result.requested ? "success" : "warning"}
		role="status"
	>
		{requestInstanceExport.result.requested
			? m.export_requested()
			: m.export_already_active()}
	</Alert>
{/if}
<Form form={requestInstanceExport}>
	<Button>{m.export_create()}</Button>
</Form>

<Heading level={2}>{m.export_list_heading()}</Heading>
<P>
	<A standalone href={resolve("/(app)/admin/export")} data-sveltekit-reload>
		{m.export_reload()}
	</A>
</P>
<Table>
	<TableCaption class="sr-only">{m.export_caption()}</TableCaption>
	<TableHead>
		<TableRow>
			<TableHeaderCell>{m.export_column_requested()}</TableHeaderCell>
			<TableHeaderCell>{m.export_column_by()}</TableHeaderCell>
			<TableHeaderCell>{m.export_column_state()}</TableHeaderCell>
			<TableHeaderCell>{m.export_column_size()}</TableHeaderCell>
			<TableHeaderCell>{m.export_column_expires()}</TableHeaderCell>
			<TableHeaderCell>{m.export_column_actions()}</TableHeaderCell>
		</TableRow>
	</TableHead>
	<TableBody>
		{#each list as entry (entry.id)}
			<TableRow>
				<TableCell>{m.export_time({ at: entry.requestedAt })}</TableCell>
				<TableCell>{entry.requestedBy ?? m.export_unknown_user()}</TableCell>
				<TableCell>
					<Badge color={states[entry.state].color}>
						{states[entry.state].label()}
					</Badge>
				</TableCell>
				<TableCell>
					{#if entry.size !== null}{m.export_size({ size: entry.size })}{/if}
				</TableCell>
				<TableCell>
					{#if entry.expiresAt}{m.export_time({ at: entry.expiresAt })}{/if}
				</TableCell>
				<TableCell>
					{#if entry.state === "ready"}
						<form
							method="POST"
							action={resolve("/(app)/admin/export/[id]/download", {
								id: entry.id,
							})}
						>
							<Button>{m.export_download()}</Button>
						</form>
					{/if}
				</TableCell>
			</TableRow>
		{:else}
			<TableRow>
				<TableCell colspan={6}>{m.export_none()}</TableCell>
			</TableRow>
		{/each}
	</TableBody>
</Table>
