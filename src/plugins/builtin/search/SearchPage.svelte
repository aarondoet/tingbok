<!--
	The search page: a GET form with the query, the kind, the meeting type and the dates, the results of the
	request with their pages. It works without JavaScript (the server answered the request with `data`); with
	JavaScript the form runs the query in place.
-->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import {
		A,
		Alert,
		Button,
		Field,
		Heading,
		Input,
		NoScriptNotice,
		P,
		Select,
	} from "@tingbok/plugin-sdk/ui";
	import { untrack } from "svelte";
	import type { ResultsDto } from "./actions.ts";
	import { m } from "./i18n.gen.js";
	import { type SearchPageData, pageHref } from "./page.ts";
	import ResultList from "./ResultList.svelte";

	/** Visitors on public pages search without the actions: their form is a plain GET. */
	const {
		data,
		anonymous = false,
	}: { data: SearchPageData; anonymous?: boolean } = $props();

	const actions = usePluginActions("builtin:search");

	let results = $state.raw<ResultsDto | undefined>(untrack(() => data.results));
	let failed = $state(false);
	let query = $state(
		untrack(() => ({
			q: data.params["q"] ?? "",
			kind: data.params["kind"] ?? "",
			from: data.params["from"] ?? "",
			to: data.params["to"] ?? "",
		})),
	);

	const formParams = (): Record<string, string> => ({
		q: query.q,
		kind: query.kind,
		from: query.from,
		to: query.to,
	});

	async function run(event: SubmitEvent) {
		event.preventDefault();
		failed = false;
		try {
			results = await actions.query({ ...formParams(), page: "1" });
		} catch {
			failed = true;
		}
	}
</script>

<div class="space-y-4">
	<Heading level={1}>{m.page_title()}</Heading>
	<NoScriptNotice />

	<form
		role="search"
		aria-label={m.form_label()}
		class="flex flex-wrap items-end gap-3"
		method="get"
		action=""
		onsubmit={anonymous ? undefined : run}
	>
		<Field label={m.field_query()}>
			<Input name="q" bind:value={query.q} type="search" maxlength={200} />
		</Field>
		<Field label={m.field_kind()}>
			<Select name="kind" bind:value={query.kind}>
				<option value="">{m.filter_any()}</option>
				{#each results?.kinds ?? [] as kind (kind.id)}
					<option value={kind.id}>{kind.label}</option>
				{/each}
			</Select>
		</Field>
		<Field label={m.field_from()}>
			<Input
				name="from"
				bind:value={query.from}
				pattern={"\\d{4}-\\d{2}-\\d{2}"}
				placeholder={m.date_placeholder()}
			/>
		</Field>
		<Field label={m.field_to()}>
			<Input
				name="to"
				bind:value={query.to}
				pattern={"\\d{4}-\\d{2}-\\d{2}"}
				placeholder={m.date_placeholder()}
			/>
		</Field>
		<Button type="submit">{m.submit()}</Button>
	</form>

	{#if failed}
		<Alert kind="danger">{m.failed()}</Alert>
	{:else if data.notice !== undefined}
		<P>{data.notice}</P>
	{:else if results !== undefined}
		<P role="status">{m.count_results({ count: results.total })}</P>
		{#if results.rows.length > 0}
			<ResultList rows={results.rows} />
			<nav aria-label={m.pages_label()} class="flex gap-3 text-sm">
				{#if results.page > 1}
					<A href={pageHref("", { ...formParams() }, results.page - 1)}>
						{m.previous()}
					</A>
				{/if}
				<span>{m.page_of({ page: results.page, pages: results.pages })}</span>
				{#if results.page < results.pages}
					<A href={pageHref("", { ...formParams() }, results.page + 1)}>
						{m.next()}
					</A>
				{/if}
			</nav>
		{:else}
			<P>{m.no_results()}</P>
		{/if}
	{/if}
</div>
