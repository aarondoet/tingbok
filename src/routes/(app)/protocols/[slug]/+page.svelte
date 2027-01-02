<!--
	A protocol's page: its status, the version shown, and its text. With JavaScript the editors open on
	the protocol's room; without it the read-only view shows the text, and the page says that editing
	needs JavaScript.
-->
<script lang="ts">
	import {
		A,
		Alert,
		Badge,
		Button,
		ConfirmDialog,
		Form,
		NoScriptNotice,
		P,
	} from "@tingbok/plugin-sdk/ui";
	import { m } from "#lib/i18n/generated/messages.js";
	import OutlineView from "#lib/protocols/OutlineView.svelte";
	import AgendaLockBanner from "#lib/protocols/AgendaLockBanner.svelte";
	import ProtocolHeader from "#lib/protocols/ProtocolHeader.svelte";
	import { statusLabel } from "#lib/protocols/status.ts";
	import { lazy, Replaceable, Slot } from "@tingbok/plugin-sdk/client";
	import ProtocolSidebar from "#lib/protocols/ProtocolSidebar.svelte";
	import ProtocolToolbar from "#lib/protocols/ProtocolToolbar.svelte";
	import { page } from "$app/state";
	import { onMount, setContext } from "svelte";
	import { ATTACHMENT_BASE, attachmentPath } from "#lib/attachments.ts";
	import SearchEnginesForm from "#lib/protocols/SearchEnginesForm.svelte";
	import AttachmentsPanel from "#lib/protocols/AttachmentsPanel.svelte";
	import {
		compile,
		remove,
		reopen,
		start,
		unpublish,
	} from "#lib/remote/protocols.remote.ts";
	import {
		DeleteProtocol,
		ProtocolAction,
	} from "#lib/remote/protocols.schema.ts";
	import type { PageProps } from "./$types";

	const ProtocolEditors = lazy(
		() => import("#lib/protocols/ProtocolEditors.svelte"),
	);
	let { data }: PageProps = $props();

	// Images in the text load through the protocol's attachment route.
	setContext(ATTACHMENT_BASE, attachmentPath(data.slug, "").slice(0, -1));

	// The dialog asks only when JavaScript runs: until then the delete button leads to the confirmation page.
	let asks = $state(false);
	onMount(() => {
		asks = true;
	});

	const title = $derived(
		m.protocol_view_title({ type: data.typeName, date: data.date }),
	);
	const slotProps = $derived({
		protocolId: data.id,
		typeId: data.typeId,
		status: data.status,
		canEdit: data.canEdit,
		canReadInternal: data.canInternal,
	});
</script>

<div class="flex flex-col gap-2">
	<Replaceable
		key="ProtocolHeader"
		component={ProtocolHeader}
		props={{
			protocolId: data.id,
			typeId: data.typeId,
			title,
			status: data.status,
			statusLabel: statusLabel(data.status),
			hasInternal: data.hasInternal,
			badges: data.badges,
		}}
	/>
	<Slot name="protocol.header" props={slotProps} />

	{#if data.actions.length > 0}
		<div class="flex flex-wrap items-center gap-2">
			{#each data.actions as action (action)}
				{const form = $derived({ start, compile, reopen }[action])}
				<Form form={form.preflight(ProtocolAction)}>
					<input {...form.fields.protocolId.as("hidden", data.id)} />
					<input {...form.fields.version.as("hidden", String(data.version))} />
					<Button
						type="submit"
						color={action === "reopen" ? "secondary" : "primary"}
					>
						{{
							start: m.protocol_action_start(),
							compile: m.protocol_action_compile(),
							reopen: m.protocol_action_reopen(),
						}[action]}
					</Button>
				</Form>
			{/each}
		</div>
	{/if}
	{#if data.canUnpublish}
		<Form form={unpublish.preflight(ProtocolAction)}>
			{#snippet confirmation({ confirm, abort })}
				<ConfirmDialog
					title={m.protocol_unpublish_title({ name: title })}
					confirmLabel={m.protocol_unpublish_confirm()}
					danger
					onconfirm={confirm}
					onabort={abort}
				>
					{m.protocol_unpublish_consequence()}
				</ConfirmDialog>
			{/snippet}
			<input {...unpublish.fields.protocolId.as("hidden", data.id)} />
			<input {...unpublish.fields.version.as("hidden", String(data.version))} />
			<Button type="submit" color="danger">
				{m.protocol_action_unpublish()}
			</Button>
		</Form>
	{/if}
	{#if data.status === "draft"}
		<P>
			{#if data.draftedAt}{m.protocol_view_drafted({ at: data.draftedAt })}{/if}
			{#if data.compiledAt}{m.protocol_view_compiled({
					at: data.compiledAt,
				})}{/if}
			{#if data.textChanged}<Badge color="warning">
					{m.protocol_view_text_changed()}
				</Badge>{/if}
		</P>
	{/if}

	{#if data.canInternal}
		<P>
			{data.showPublic
				? m.protocol_view_version_public()
				: m.protocol_view_version_internal()}
			{#if data.showPublic}
				<A standalone href={page.url.pathname}>
					{m.protocol_view_internal_link()}
				</A>
			{:else}
				<A standalone href="?version=public">{m.protocol_view_public_link()}</A>
			{/if}
			<A standalone href={`${page.url.pathname}/history`}>
				{m.protocol_view_history_link()}
			</A>
		</P>
	{/if}

	<P class="flex flex-wrap items-center gap-2">
		<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- a download link to the export route -->
		<A standalone href={`${page.url.pathname}/export.pdf`}>
			{m.protocol_view_pdf_link()}
		</A>
		{#if data.canInternal}
			<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- a download link to the export route -->
			<A standalone href={`${page.url.pathname}/export.pdf?version=internal`}>
				{m.protocol_view_pdf_internal_link()}
			</A>
		{/if}
		<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- a download link to the export route -->
		<A standalone href={`${page.url.pathname}/export.zip`}>
			{m.protocol_view_zip_link()}
		</A>
		{#if data.canInternal}
			<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- a download link to the export route -->
			<A standalone href={`${page.url.pathname}/export.zip?version=internal`}>
				{m.protocol_view_zip_internal_link()}
			</A>
		{/if}
		<Slot
			name="protocol.downloads"
			props={{
				protocolId: data.id,
				typeId: data.typeId,
				slug: data.slug,
				status: data.status,
				canReadInternal: data.canInternal,
			}}
		/>
	</P>

	{#if data.status === "published" || data.status === "publishing"}
		<P>{m.protocol_view_published()}</P>
	{:else if !data.canEdit}
		<P>{m.protocol_view_read_only()}</P>
	{/if}

	{#if data.agendaLockedAt}
		<AgendaLockBanner
			lockedAt={data.agendaLockedAt}
			override={data.canOverrideAgenda}
		/>
	{/if}

	<ProtocolToolbar
		protocolId={data.id}
		hasInternal={data.hasInternal}
		canEdit={data.canEdit}
	/>

	<!-- The column of the sidebar exists only when a plugin shows a panel. -->
	<div
		class="flex flex-col gap-4 md:has-[>aside:not(:empty)]:grid md:grid-cols-[minmax(0,1fr)_18rem] md:items-start"
	>
		<div class="min-w-0 md:w-full">
			{#if data.openEditors}
				<NoScriptNotice />
				<noscript>
					<OutlineView
						items={data.outline}
						protocolId={data.id}
						version={data.showPublic ? "public" : "internal"}
					/>
				</noscript>
				<ProtocolEditors
					protocolId={data.id}
					canEdit={data.canEdit}
					tags={data.tags}
					planned={data.planned}
					status={data.status}
					draftedAt={data.draftedAt}
					agendaLockedAt={data.agendaLockedAt}
					canOverrideAgenda={data.canOverrideAgenda}
					protocolDate={data.protocolDate}
					pluginRules={data.pluginRules}
					layout={data.layout}
					locale={data.locale}
					timeZone={data.timeZone}
					meetingType={data.meetingType}
					directory={data.directory}
					items={data.items}
					userName={data.userName}
					slug={data.slug}
					attachments={data.attachments}
					canUpload={data.canUpload}
					canPublish={data.canPublish}
					version={data.version}
					indexing={data.indexing}
					hasInternal={data.hasInternal}
					canChangeIndexing={data.canIndexing}
					{title}
				/>
			{:else}
				{#if data.outline.length === 0}
					<P>{m.protocol_view_empty()}</P>
				{:else}
					<OutlineView
						items={data.outline}
						protocolId={data.id}
						version={data.showPublic ? "public" : "internal"}
						actions={{ canEdit: data.canEdit }}
					/>
				{/if}
				<!-- Below the read-only view: what plugins add to a protocol that is not edited here (such as the approval of published minutes). -->
				<Slot
					name="protocol.view.footer"
					props={{
						protocolId: data.id,
						typeId: data.typeId,
						status: data.status,
						canEdit: data.isEditor,
					}}
				/>
			{/if}
		</div>
		<ProtocolSidebar {...slotProps} editing={data.openEditors} />
	</div>

	{#if data.canIndexing}
		<div id="search-engines">
			<SearchEnginesForm
				protocolId={data.id}
				own={data.ownIndexing}
				effective={data.indexing}
				source={data.indexingSource}
				anonymousRead={data.anonymousRead}
				saved={data.indexingSaved}
			/>
		</div>
	{/if}

	<AttachmentsPanel
		slug={data.slug}
		protocolId={data.id}
		attachments={data.attachments}
		canUpload={data.canUpload}
	/>

	{#if data.canDelete}
		<Form form={remove.preflight(DeleteProtocol)}>
			{#snippet confirmation({ confirm, abort })}
				<ConfirmDialog
					title={m.protocol_delete_title({ name: title })}
					confirmLabel={m.protocol_action_delete()}
					danger
					onconfirm={confirm}
					onabort={abort}
				>
					{m.protocol_delete_consequence()}
				</ConfirmDialog>
			{/snippet}
			{#each remove.fields.allIssues() as issue, index (index)}
				<Alert kind="danger" role="alert">{issue.message}</Alert>
			{/each}
			<input {...remove.fields.protocolId.as("hidden", data.id)} />
			<input {...remove.fields.version.as("hidden", String(data.version))} />
			<input {...remove.fields.confirmed.as("hidden", asks ? "yes" : "no")} />
			<Button type="submit" color="danger">{m.protocol_action_delete()}</Button>
		</Form>
	{/if}
	<Slot name="protocol.footer" props={slotProps} />
</div>
