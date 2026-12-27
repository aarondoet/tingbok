<!--
	The search page, signed in and on public pages: a GET form with the query, the kind, the meeting type and
	the dates, and the results of the request with their pages. The server answers the request (`data`), so
	the page works without JavaScript; the form needs no script of its own.
-->
<script lang="ts">
	import {
		A,
		Alert,
		Button,
		Field,
		Heading,
		Input,
		P,
		Select,
	} from "@tingbok/plugin-sdk/ui";
	import type { ResultsDto } from "./actions.ts";
	import { m } from "./i18n.gen.js";
	import { type SearchPageData, pageHref } from "./page.ts";
	import ResultList from "./ResultList.svelte";
	import { textOf } from "./text.ts";

	const { data }: { data: SearchPageData } = $props();

	const results = $derived(data.output as ResultsDto | undefined);
	const kinds = $derived(results?.kinds ?? []);
	const formValue = (key: string): string => data.params[key] ?? "";
	const formParams = (): Record<string, string> => ({
		q: formValue("q"),
		kind: formValue("kind"),
		from: formValue("from"),
		to: formValue("to"),
	});
</script>

<div class="space-y-4">
	<Heading level={1}>{m.page_title()}</Heading>

	<form
		role="search"
		aria-label={m.form_label()}
		class="flex flex-wrap items-end gap-3"
		method="get"
		action=""
	>
		<Field label={m.field_query()}>
			<Input name="q" value={formValue("q")} type="search" maxlength={200} />
		</Field>
		<Field label={m.field_kind()}>
			<Select name="kind" value={formValue("kind")}>
				<option value="">{m.filter_any()}</option>
				<!-- v8 ignore start -- generated fallbacks of the interpolated label and the option value: the kinds are typed and loaded with the page, so the null path never runs -->
				{#each kinds as kind (kind.id)}
					<option value={kind.id}>{textOf(kind.label)}</option>
				{/each}
				<!-- v8 ignore stop -->
			</Select>
		</Field>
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
					<A standalone href={pageHref("", formParams(), results.page - 1)}>
						{m.previous()}
					</A>
				{/if}
				<span>{m.page_of({ page: results.page, pages: results.pages })}</span>
				{#if results.page < results.pages}
					<A standalone href={pageHref("", formParams(), results.page + 1)}>
						{m.next()}
					</A>
				{/if}
			</nav>
		{:else}
			<P>{m.no_results()}</P>
		{/if}
	{/if}
</div>
