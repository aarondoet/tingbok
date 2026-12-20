<!--
	A protocol's history: the timeline of its versions with their authors, one version read-only, and the
	diff of any two with authorship colours. Reading uses plain links and a GET form, so it works without
	JavaScript. Saving a named version and restoring are remote forms; restoring asks first.
-->
<script lang="ts">
	import {
		A,
		Alert,
		Badge,
		Button,
		ConfirmDialog,
		Field,
		Form,
		Heading,
		Input,
		P,
		Select,
	} from "@tingbok/plugin-sdk/ui";
	import HelpLink from "#lib/docs/HelpLink.svelte";
	import { m } from "#lib/i18n/generated/messages.js";
	import { authoredSegments } from "#lib/history/diff.ts";
	import HistoryText from "#lib/history/HistoryText.svelte";
	import { name, restore } from "#lib/remote/history.remote.ts";
	import {
		NameVersion,
		RestoreVersion,
		VERSION_LABEL_MAX,
	} from "#lib/remote/history.schema.ts";
	import type { PageProps } from "./$types";

	let { data }: PageProps = $props();

	const kindLabel = $derived({
		auto: m.history_kind_auto(),
		named: m.history_kind_named(),
		publish: m.history_kind_publish(),
	});
	const messages = (issues: { message: string }[] | undefined) =>
		issues?.map((issue) => issue.message);

	/** The text shown for a version in a select. */
	function optionText(version: (typeof data.versions)[number]): string {
		return version.label
			? m.history_option_labelled({
					label: version.label,
					at: version.createdAt,
				})
			: m.history_option({
					kind: kindLabel[version.kind],
					at: version.createdAt,
				});
	}
	// The comparison's two selects start on the newest version and the current text, and keep the
	// person's choice; the defaults follow the data, which changes when a version is saved.
	let fromChoice = $state<string>();
	let toChoice = $state<string>();
	const from = $derived(fromChoice ?? data.versions[0]?.id);
	const to = $derived(toChoice ?? data.current);
	const base = $derived(`/protocols/${data.slug}/history`);
</script>

<div class="flex flex-col gap-3">
	<div class="flex flex-col gap-1">
		<Heading level={1}>
			{m.history_title({ type: data.typeName, date: data.date })}
		</Heading>
		<div class="flex flex-wrap items-center gap-x-3">
			<A standalone href={`/protocols/${data.slug}`}>{m.history_back()}</A>
			<HelpLink topic="history" subject={m.docs_subject_history()} />
		</div>
	</div>

	{#if data.shown}
		<section class="flex flex-col gap-1" aria-labelledby="version-heading">
			<Heading level={2} id="version-heading">
				{data.shown.version
					? (data.shown.version.label ??
						m.history_option({
							kind: kindLabel[data.shown.version.kind],
							at: data.shown.version.createdAt,
						}))
					: m.history_current()}
			</Heading>
			<HistoryText
				segments={authoredSegments(data.shown)}
				users={data.shown.users}
			/>
			<P><A standalone href={base}>{m.history_close()}</A></P>
		</section>
	{/if}

	{#if data.diff}
		<section class="flex flex-col gap-1" aria-labelledby="diff-heading">
			<Heading level={2} id="diff-heading">{m.history_diff_heading()}</Heading>
			{#if data.diff.segments.every((segment) => segment.change === "same")}
				<P>{m.history_diff_identical()}</P>
			{/if}
			<HistoryText segments={data.diff.segments} users={data.diff.users} />
			<P><A standalone href={base}>{m.history_close()}</A></P>
		</section>
	{/if}

	<section class="flex flex-col gap-2" aria-labelledby="timeline-heading">
		<Heading level={2} id="timeline-heading">{m.history_timeline()}</Heading>
		{#if data.notice}
			<Alert kind="success" role="status">
				{{
					named: m.history_named(),
					restored: m.history_restored(),
					unchanged: m.history_restore_unchanged(),
				}[data.notice]}
			</Alert>
		{/if}
		<ol class="flex flex-col gap-1">
			<li class="flex flex-wrap items-baseline gap-2">
				<span class="font-medium">{m.history_current()}</span>
				<A standalone href={`${base}?version=${data.current}`}>
					{m.history_view()}
				</A>
			</li>
			{#each data.versions as version (version.id)}
				<li class="flex flex-wrap items-baseline gap-2">
					<span class="font-medium">
						{version.label ?? m.history_unnamed()}
					</span>
					<Badge>{kindLabel[version.kind]}</Badge>
					<span class="text-sm text-muted">
						{version.createdBy
							? m.history_by({
									at: version.createdAt,
									author: version.createdBy.name,
								})
							: m.history_at({ at: version.createdAt })}
					</span>
					{#if version.restoredFromId}
						<span class="text-sm text-muted">{m.history_restore_point()}</span>
					{/if}
					<A standalone href={`${base}?version=${version.id}`}>
						{m.history_view()}
					</A>
					<A standalone href={`${base}?from=${version.id}&to=${data.current}`}>
						{m.history_compare_current()}
					</A>
					{#if data.canEdit}
						<Form
							form={restore.for(version.id).preflight(RestoreVersion)}
							class="inline"
						>
							{#snippet confirmation({ confirm, abort })}
								<ConfirmDialog
									title={m.history_restore_title()}
									confirmLabel={m.history_restore_confirm()}
									onconfirm={confirm}
									onabort={abort}
								>
									{m.history_restore_consequence()}
								</ConfirmDialog>
							{/snippet}
							<input
								{...restore
									.for(version.id)
									.fields.protocolId.as("hidden", data.protocolId)}
							/>
							<input
								{...restore
									.for(version.id)
									.fields.versionId.as("hidden", version.id)}
							/>
							<Button type="submit">{m.history_restore()}</Button>
						</Form>
					{/if}
				</li>
			{/each}
		</ol>
		{#if data.versions.length === 0}
			<P>{m.history_empty()}</P>
		{/if}
	</section>

	<section class="flex flex-col gap-1" aria-labelledby="compare-heading">
		<Heading level={2} id="compare-heading">{m.history_compare()}</Heading>
		<form method="GET" action={base} class="flex flex-wrap items-end gap-2">
			<Field label={m.history_compare_from()}>
				<Select
					name="from"
					bind:value={() => from, (value) => (fromChoice = value)}
				>
					{#each data.versions as version (version.id)}
						<option value={version.id + ""}>
							{optionText(version)}
						</option>
					{/each}
				</Select>
			</Field>
			<Field label={m.history_compare_to()}>
				<Select name="to" bind:value={() => to, (value) => (toChoice = value)}>
					<option value={data.current + ""}>
						{m.history_current()}
					</option>
					{#each data.versions as version (version.id)}
						<option value={version.id + ""}>
							{optionText(version)}
						</option>
					{/each}
				</Select>
			</Field>
			<Button type="submit">{m.history_compare_submit()}</Button>
		</form>
	</section>

	{#if data.canEdit}
		<section class="flex flex-col gap-1" aria-labelledby="name-heading">
			<Heading level={2} id="name-heading">{m.history_name_heading()}</Heading>
			<form
				{...name.preflight(NameVersion)}
				class="flex flex-wrap items-end gap-2"
				novalidate
			>
				<input {...name.fields.protocolId.as("hidden", data.protocolId)} />
				<Field
					label={m.history_name_label()}
					error={messages(name.fields.label.issues())}
					required
				>
					<Input
						{...name.fields.label.as("text")}
						maxlength={VERSION_LABEL_MAX}
						required
					/>
				</Field>
				<Button type="submit">{m.history_name_submit()}</Button>
			</form>
		</section>
	{/if}
</div>
