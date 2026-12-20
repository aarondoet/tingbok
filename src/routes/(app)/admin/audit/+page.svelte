<!--
	The audit log: the entries newest first, filtered by actor, action, target
	and a date range, with the details of one entry in a drawer, a CSV download of the filter and
	a check of the hash chain. The filter, paging and verification are plain forms and links; the
	drawer needs JavaScript, which the notice says.
-->
<script lang="ts">
	import {
		A,
		Alert,
		Button,
		Code,
		Drawer,
		Field,
		Form,
		Heading,
		Input,
		NoScriptNotice,
		P,
		Select,
		Table,
		TableBody,
		TableCaption,
		TableCell,
		TableHead,
		TableHeaderCell,
		TableRow,
	} from "@tingbok/plugin-sdk/ui";
	import { goto } from "@tingbok/plugin-sdk/ui";
	import { m } from "#lib/i18n/generated/messages.js";
	import { verifyAudit } from "#lib/remote/audit.remote.ts";
	import { VerifyAudit } from "#lib/remote/audit.schema.ts";
	import type { PageProps } from "./$types";

	let { data }: PageProps = $props();

	const actorKinds: Record<string, () => string> = {
		user: m.audit_actor_user,
		token: m.audit_actor_token,
		system: m.audit_actor_system,
		plugin: m.audit_actor_plugin,
		anonymous: m.audit_actor_anonymous,
	};
	const reasons: Record<string, () => string> = {
		hash: m.audit_reason_hash,
		link: m.audit_reason_link,
		anchor: m.audit_reason_anchor,
	};
	const targetOf = (entry: {
		targetKind: string | null;
		targetId: string | null;
	}) =>
		entry.targetId === null
			? ""
			: [entry.targetKind, entry.targetId]
					.filter((part) => part !== null)
					.join(": ");

	// The drawer opens with the entry in the URL and closes by going back to the list.
	let open = $derived(data.selected !== undefined);
	function close() {
		goto(data.links.close);
	}
</script>

<div class="flex flex-col gap-2">
	<Heading level={1}>{m.audit_title()}</Heading>
	<P class="max-w-prose">{m.audit_intro()}</P>
	<NoScriptNotice />

	<form method="get" class="flex flex-col gap-2">
		<Heading level={2}>{m.audit_filters_title()}</Heading>
		<div class="flex flex-wrap items-end gap-2">
			<Field label={m.audit_filter_actor()}>
				<Select name="actor" value={data.values.actor}>
					<option value="">{m.audit_filter_actor_any()}</option>
					<option value="user">{m.audit_actor_user()}</option>
					<option value="token">{m.audit_actor_token()}</option>
					<option value="system">{m.audit_actor_system()}</option>
					<option value="plugin">{m.audit_actor_plugin()}</option>
					<option value="anonymous">{m.audit_actor_anonymous()}</option>
				</Select>
			</Field>
			<Field
				label={m.audit_filter_action()}
				hint={m.audit_filter_action_hint()}
			>
				<Input name="action" value={data.values.action} />
			</Field>
			<Field label={m.audit_filter_target()}>
				<Input name="target" value={data.values.target} />
			</Field>
			<Field label={m.audit_filter_from()} hint={m.audit_filter_dates_hint()}>
				<Input
					name="from"
					value={data.values.from}
					placeholder={m.audit_date_placeholder()}
				/>
			</Field>
			<Field label={m.audit_filter_to()}>
				<Input
					name="to"
					value={data.values.to}
					placeholder={m.audit_date_placeholder()}
				/>
			</Field>
			<Button type="submit">{m.audit_filter_apply()}</Button>
		</div>
		<div class="flex flex-wrap gap-2">
			<A standalone href={data.links.clear}>{m.audit_filter_clear()}</A>
			<A standalone href={data.links.export}>{m.audit_export()}</A>
		</div>
	</form>

	{#if data.entries.length === 0}
		<P>{m.audit_empty()}</P>
	{:else}
		<Table>
			<TableCaption class="sr-only">{m.audit_caption()}</TableCaption>
			<TableHead>
				<TableRow>
					<TableHeaderCell>{m.audit_column_when()}</TableHeaderCell>
					<TableHeaderCell>{m.audit_column_actor()}</TableHeaderCell>
					<TableHeaderCell>{m.audit_column_action()}</TableHeaderCell>
					<TableHeaderCell>{m.audit_column_target()}</TableHeaderCell>
					<TableHeaderCell>
						<span class="sr-only">{m.audit_details()}</span>
					</TableHeaderCell>
				</TableRow>
			</TableHead>
			<TableBody>
				{#each data.entries as entry (entry.id)}
					<TableRow>
						<TableCell>{m.audit_time({ at: entry.at })}</TableCell>
						<TableCell>
							{actorKinds[entry.actorKind]!()}
							<span class="break-all text-muted">{entry.actorId}</span>
						</TableCell>
						<TableCell><Code class="break-all">{entry.action}</Code></TableCell>
						<TableCell class="break-all">{targetOf(entry)}</TableCell>
						<TableCell>
							<A
								standalone
								href={entry.href}
								aria-label={m.audit_details_of({ seq: entry.seq })}
							>
								{m.audit_details()}
							</A>
						</TableCell>
					</TableRow>
				{/each}
			</TableBody>
		</Table>
		<A standalone href={data.links.newest}>{m.audit_newest()}</A>
		{#if data.links.older}
			<A standalone href={data.links.older}>{m.audit_older()}</A>
		{/if}
	{/if}

	{#if data.selected}
		<Drawer
			title={m.audit_drawer_title({ seq: data.selected.seq })}
			bind:open
			onclose={close}
		>
			<dl class="grid grid-cols-[auto_1fr] gap-x-2 gap-y-1">
				<dt class="font-medium">{m.audit_detail_at()}</dt>
				<dd>{m.audit_time({ at: data.selected.at })}</dd>
				<dt class="font-medium">{m.audit_detail_actor()}</dt>
				<dd class="break-all">
					{actorKinds[data.selected.actorKind]!()}
					{data.selected.actorId}
				</dd>
				<dt class="font-medium">{m.audit_detail_action()}</dt>
				<dd class="break-all"><Code>{data.selected.action}</Code></dd>
				<dt class="font-medium">{m.audit_detail_target()}</dt>
				<dd class="break-all">
					{targetOf(data.selected) || m.audit_detail_none()}
				</dd>
				<dt class="font-medium">{m.audit_detail_metadata()}</dt>
				<dd>
					<Code class="block whitespace-pre-wrap break-all">
						{JSON.stringify(data.selected.metadata, null, 2)}
					</Code>
				</dd>
				<dt class="font-medium">{m.audit_detail_ip()}</dt>
				<dd class="break-all">{data.selected.ip ?? m.audit_detail_none()}</dd>
				<dt class="font-medium">{m.audit_detail_user_agent()}</dt>
				<dd class="break-all">
					{data.selected.userAgent ?? m.audit_detail_none()}
				</dd>
				<dt class="font-medium">{m.audit_detail_request()}</dt>
				<dd class="break-all">
					{data.selected.requestId ?? m.audit_detail_none()}
				</dd>
				<dt class="font-medium">{m.audit_detail_prev_hash()}</dt>
				<dd class="break-all"><Code>{data.selected.prevHash}</Code></dd>
				<dt class="font-medium">{m.audit_detail_hash()}</dt>
				<dd class="break-all"><Code>{data.selected.hash}</Code></dd>
			</dl>
		</Drawer>
	{/if}

	<section class="flex flex-col gap-2">
		<Heading level={2}>{m.audit_verify_title()}</Heading>
		<P class="max-w-prose">{m.audit_verify_intro()}</P>
		<Form form={verifyAudit.preflight(VerifyAudit)}>
			<Button type="submit">{m.audit_verify_button()}</Button>
		</Form>
		{#if verifyAudit.result}
			{#if verifyAudit.result.ok}
				<Alert kind="success" role="status">
					{m.audit_verify_ok({ count: verifyAudit.result.checked })}
				</Alert>
			{:else}
				<Alert kind="danger" role="alert">
					{m.audit_verify_broken({
						seq: verifyAudit.result.failure.seq,
						reason: reasons[verifyAudit.result.failure.reason]!(),
					})}
				</Alert>
			{/if}
		{/if}
	</section>
</div>
