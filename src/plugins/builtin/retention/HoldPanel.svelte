<!-- The protocols under a legal hold: lifting one asks first; a new one names its protocol by type and day. -->
<script lang="ts">
	import { Temporal } from "@tingbok/plugin-sdk/time";
	import {
		Alert,
		Button,
		ConfirmDialog,
		type ConfirmationSnippet,
		DataTable,
		DatePicker,
		Field,
		Heading,
		Input,
		P,
		requestConfirmation,
		Select,
		toast,
	} from "@tingbok/plugin-sdk/ui";
	import { untrack } from "svelte";
	import { errorText } from "./errors.ts";
	import { m } from "./i18n.gen.js";
	import type { Overview, RetentionActions } from "./view.ts";

	type Props = {
		actions: RetentionActions;
		holds: Overview["holds"];
		types: Overview["types"];
		onchanged: () => Promise<void>;
	};
	const { actions, holds, types, onchanged }: Props = $props();
	type Hold = Overview["holds"][number];

	let error = $state<string | undefined>();
	let typeId = $state("");
	let date = $state<Temporal.PlainDate | undefined>();
	let protocolId = $state("");
	let reason = $state("");
	let found = $state<{ id: string; slug: string }[] | undefined>();

	$effect(() => {
		const type = typeId;
		const day = date?.toString();
		found = undefined;
		protocolId = "";
		if (type === "" || day === undefined) return;
		let current = true;
		// A call reads and writes state of its own (what is pending), which must not run this again.
		untrack(() => actions.findProtocols({ typeId: type, date: day })).then(
			(protocols) => {
				if (!current) return;
				found = protocols;
				protocolId = protocols.length === 1 ? protocols[0]!.id : "";
			},
			() => {
				if (current) error = errorText();
			},
		);
		return () => {
			current = false;
		};
	});

	/** Runs a change and loads the page's data again, also after a refusal: then the list was out of date. */
	async function change(
		call: () => Promise<{ refused?: string | undefined }>,
	): Promise<boolean> {
		error = undefined;
		try {
			const { refused } = await call();
			if (refused !== undefined) error = errorText(refused);
			await onchanged();
			return refused === undefined;
		} catch {
			error = errorText();
			return false;
		}
	}

	async function add(event: SubmitEvent) {
		event.preventDefault();
		if (await change(() => actions.setHold({ protocolId, reason }))) {
			toast(m.holds_set_done(), "success");
			typeId = "";
			date = undefined;
			reason = "";
		}
	}

	async function lift(entry: Hold) {
		if (!(await requestConfirmation(confirmLift, entry.title))) return;
		const { protocolId, pluginId } = entry;
		await change(() => actions.liftHold({ protocolId, pluginId }));
	}
</script>

{#snippet confirmLift({
	confirm,
	abort,
	data,
}: Parameters<ConfirmationSnippet<string>>[0])}
	<ConfirmDialog
		title={m.holds_lift_title({ name: data })}
		confirmLabel={m.holds_lift_confirm()}
		danger
		onconfirm={confirm}
		onabort={abort}
	>
		{m.holds_lift_consequence()}
	</ConfirmDialog>
{/snippet}

{#snippet protocolCell(row: Hold)}{row.title}{/snippet}
{#snippet reasonCell(row: Hold)}{row.reason}{/snippet}
{#snippet sinceCell(row: Hold)}
	{const at = $derived(Temporal.Instant.from(row.at))}
	{const by = $derived(row.pluginId ?? row.by)}
	{by === undefined ? m.at({ at }) : m.holds_by({ name: by, at })}
{/snippet}
{#snippet actionCell(row: Hold)}
	<Button color="secondary" onclick={() => lift(row)}>
		{row.pluginId === undefined
			? m.holds_lift({ name: row.title })
			: m.holds_lift_of({ name: row.title, plugin: row.pluginId })}
	</Button>
{/snippet}

<Heading level={2}>{m.holds_title()}</Heading>
<P class="max-w-prose">{m.holds_intro()}</P>
{#if error}<Alert kind="danger" role="alert">{error}</Alert>{/if}
<DataTable
	caption={m.holds_title()}
	key={(row) => `${row.protocolId}/${row.pluginId}`}
	rows={holds}
	columns={[
		{
			id: "protocol",
			header: m.holds_column_protocol(),
			rowHeader: true,
			cell: protocolCell,
		},
		{ id: "reason", header: m.holds_column_reason(), cell: reasonCell },
		{ id: "since", header: m.holds_column_since(), cell: sinceCell },
		{ id: "action", header: m.holds_column_action(), cell: actionCell },
	]}
>
	{#snippet empty()}{m.holds_empty()}{/snippet}
</DataTable>

<Heading level={3}>{m.holds_add_title()}</Heading>
<form class="flex max-w-xl flex-col gap-2" onsubmit={add}>
	<Field label={m.holds_type()} required>
		<Select bind:value={typeId}>
			<option value="">{m.holds_type_choose()}</option>
			<!-- v8 ignore start -- the fallback and update check the compiler adds to each option: the types come typed from the server -->
			{#each types as type (type.id)}
				<option value={type.id}>{type.name}</option>
			{/each}
			<!-- v8 ignore stop -->
		</Select>
	</Field>
	<Field label={m.holds_date()} required>
		<DatePicker bind:value={date} />
	</Field>
	{#if found?.length === 0}
		<P role="status">{m.holds_protocol_none()}</P>
	{:else if found}
		<Field label={m.holds_protocol()} required>
			<Select bind:value={protocolId}>
				<option value="">{m.holds_protocol_choose()}</option>
				<!-- v8 ignore start -- the fallback and update check the compiler adds to each option: the protocols come typed from the server -->
				{#each found as protocol (protocol.id)}
					<option value={protocol.id}>{protocol.slug}</option>
				{/each}
				<!-- v8 ignore stop -->
			</Select>
		</Field>
	{/if}
	<Field label={m.holds_reason()} required>
		<Input bind:value={reason} maxlength={500} />
	</Field>
	<div>
		<Button type="submit" disabled={protocolId === ""}>{m.holds_set()}</Button>
	</div>
</form>
