<!--
	The protocols the user may read, with filters (a GET form) and paging links. Works without JavaScript:
	each row links to the protocol's page, where the read-only view works without JavaScript too.
-->
<script lang="ts">
	import {
		A,
		Button,
		Field,
		Heading,
		Input,
		P,
		Pagination,
		Select,
		Table,
		TableBody,
		TableCaption,
		TableHead,
		TableHeaderCell,
		TableRow,
	} from "@tingbok/plugin-sdk/ui";
	import { SvelteURLSearchParams } from "svelte/reactivity";
	import Replaceable from "#lib/plugin-runtime/client/Replaceable.svelte";
	import ProtocolRow from "#lib/protocols/ProtocolRow.svelte";
	import { statusLabel } from "#lib/protocols/status.ts";
	import { m } from "#lib/i18n/generated/messages.js";
	import { resolve } from "$app/paths";
	import type { PageProps } from "./$types";

	let { data }: PageProps = $props();

	/** The URL of a page of the list, keeping the filters. */
	const href = (page: number) => {
		const params = new SvelteURLSearchParams(data.query);
		params.set("page", String(page));
		return `?${params.toString()}`;
	};
</script>

<div class="flex flex-col gap-2">
	<div class="flex flex-wrap items-baseline justify-between gap-2">
		<Heading level={1}>{m.protocols_title()}</Heading>
		{#if data.canCreate}
			<A standalone href={resolve("/(app)/protocols/new")}>
				{m.protocols_new_link()}
			</A>
		{/if}
	</div>

	{#if data.deleted}
		<P role="status">{m.protocols_deleted()}</P>
	{/if}

	<form method="GET" class="flex flex-wrap items-end gap-2" role="search">
		<Field label={m.protocols_filter_type()}>
			<Select name="type">
				<option value="" selected={!data.filters.type}>
					{m.protocols_filter_type_all()}
				</option>
				{#each data.types as type (type.id)}
					<option value={type.id} selected={type.selected}>
						{type.name}
					</option>
				{/each}
			</Select>
		</Field>
		<Field label={m.protocols_filter_status()}>
			<Select name="status">
				<option value="" selected={!data.filters.status}>
					{m.protocols_filter_status_all()}
				</option>
				{#each data.statuses as status (status.value)}
					<option value={status.value} selected={status.selected}>
						{statusLabel(status.value)}
					</option>
				{/each}
			</Select>
		</Field>
		<Field label={m.protocols_filter_from()}>
			<Input
				name="from"
				type="text"
				value={data.filters.from}
				placeholder={m.protocols_new_date_hint()}
			/>
		</Field>
		<Field label={m.protocols_filter_to()}>
			<Input
				name="to"
				type="text"
				value={data.filters.to}
				placeholder={m.protocols_new_date_hint()}
			/>
		</Field>
		<Button>{m.protocols_filter_apply()}</Button>
	</form>

	{#if data.rows.length === 0}
		<P>{m.protocols_none()}</P>
	{:else}
		<Table>
			<TableCaption class="sr-only">{m.protocols_title()}</TableCaption>
			<TableHead>
				<TableRow>
					<TableHeaderCell>{m.protocols_column_date()}</TableHeaderCell>
					<TableHeaderCell>{m.protocols_column_protocol()}</TableHeaderCell>
					<TableHeaderCell>{m.protocols_column_type()}</TableHeaderCell>
					<TableHeaderCell>{m.protocols_column_status()}</TableHeaderCell>
				</TableRow>
			</TableHead>
			<TableBody>
				{#each data.rows as row (row.id)}
					<Replaceable
						key="ProtocolRow"
						component={ProtocolRow}
						props={{
							protocolId: row.id,
							href: resolve("/(app)/protocols/[slug]", { slug: row.slug }),
							slug: row.slug,
							date: row.date,
							typeName: row.typeName,
							status: row.status,
							statusLabel: statusLabel(row.status),
							hasInternal: row.hasInternal,
						}}
					/>
				{/each}
			</TableBody>
		</Table>
		<Pagination
			page={data.page}
			pages={data.pages}
			{href}
			label={m.protocols_pages()}
		/>
	{/if}
</div>
