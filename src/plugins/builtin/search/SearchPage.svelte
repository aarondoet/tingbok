<!--
	The search page, signed in and on public pages: a GET form with the query, the kinds, the meeting type, the
	dates and the filters of the kind, when there is exactly one, and the results of the request with their pages.
	The server answers the request (`data`), so the page works without JavaScript; with it, the filters of a kind
	appear as soon as the kind is ticked.
-->
<script lang="ts">
	import {
		A,
		Alert,
		Button,
		Checkbox,
		Field,
		Heading,
		Input,
		P,
		Select,
	} from "@tingbok/plugin-sdk/ui";
	import FacetField from "./FacetField.svelte";
	import { m } from "./i18n.gen.js";
	import { type SearchPageData, listOf, pageHref } from "./page.ts";
	import ResultList from "./ResultList.svelte";
	import { textOf } from "./text.ts";

	const { data }: { data: SearchPageData } = $props();

	const filters = $derived(data.output);
	const results = $derived(
		data.output !== undefined && "rows" in data.output
			? data.output
			: undefined,
	);
	const kinds = $derived(filters?.kinds ?? []);
	const types = $derived(filters?.types ?? []);
	const formValue = (key: string): string => data.params[key] ?? "";

	// The ticked kinds: those of the request, until somebody ticks others.
	let ticked = $derived(listOf(formValue("kind")));
	const only = $derived(
		ticked.length === 1
			? kinds.find((kind) => kind.id === ticked[0])
			: undefined,
	);
	function tick(event: Event) {
		const { value, checked } = event.currentTarget as HTMLInputElement;
		ticked = checked
			? [...ticked, value]
			: ticked.filter((kind) => kind !== value);
	}

	/** A kind's name, with the number of its results when there was a search. */
	const kindLabel = ({ id, label }: { id: string; label: string }): string =>
		results === undefined
			? textOf(label)
			: m.kind_count({ kind: textOf(label), count: results.counts[id] ?? 0 });
</script>

<div class="space-y-4">
	<Heading level={1}>{m.page_title()}</Heading>

	<form
		role="search"
		aria-label={m.form_label()}
		class="space-y-3"
		method="get"
		action=""
	>
		<div class="flex flex-wrap items-end gap-3">
			<Field label={m.field_query()}>
				<Input name="q" value={formValue("q")} type="search" maxlength={200} />
			</Field>
			{#if types.length > 0}
				<Field label={m.field_type()}>
					<Select name="type" value={formValue("type")}>
						<option value="">{m.filter_any()}</option>
						<!-- v8 ignore start -- generated fallback of the option value: the types are typed and loaded with the page, so the null path never runs -->
						{#each types as type (type.id)}
							<option value={type.id}>{type.name}</option>
						{/each}
						<!-- v8 ignore stop -->
					</Select>
				</Field>
			{/if}
			<Field label={m.field_from()}>
				<Input
					name="from"
					value={formValue("from")}
					pattern={"\\d{4}-\\d{2}-\\d{2}"}
					placeholder={m.date_placeholder()}
				/>
			</Field>
			<Field label={m.field_to()}>
				<Input
					name="to"
					value={formValue("to")}
					pattern={"\\d{4}-\\d{2}-\\d{2}"}
					placeholder={m.date_placeholder()}
				/>
			</Field>
		</div>
		{#if kinds.length > 0}
			<Field label={m.field_kind()} group>
				<div class="flex flex-wrap gap-x-3">
					{#each kinds as kind (kind.id)}
						<Checkbox
							name="kind"
							value={kind.id}
							checked={ticked.includes(kind.id)}
							onchange={tick}
						>
							{kindLabel(kind)}
						</Checkbox>
					{/each}
				</div>
			</Field>
		{/if}
		{#if only !== undefined && only.facets.length > 0}
			<fieldset class="space-y-2">
				<legend class="text-sm font-medium">
					{m.facets_label({ kind: textOf(only.label) })}
				</legend>
				<div class="flex flex-wrap items-end gap-3">
					{#each only.facets as facet (`${only.id} ${facet.key}`)}
						<FacetField {facet} params={data.params} />
					{/each}
				</div>
			</fieldset>
		{/if}
		<Button type="submit">{m.submit()}</Button>
	</form>

	{#if data.notice !== undefined}
		<Alert kind="danger">{data.notice}</Alert>
	{:else if results !== undefined}
		<P role="status">{m.count_results({ count: results.total })}</P>
		{#if results.rows.length > 0}
			<ResultList rows={results.rows} />
			<nav aria-label={m.pages_label()} class="flex gap-3 text-sm">
				{#if results.page > 1}
					<A standalone href={pageHref("", data.params, results.page - 1)}>
						{m.previous()}
					</A>
				{/if}
				<span>{m.page_of({ page: results.page, pages: results.pages })}</span>
				{#if results.page < results.pages}
					<A standalone href={pageHref("", data.params, results.page + 1)}>
						{m.next()}
					</A>
				{/if}
			</nav>
		{:else}
			<P>{m.no_results()}</P>
		{/if}
	{/if}
</div>
