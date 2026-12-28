<!--
	The dialog that changes an event the user created: for a series first which dates (`DatesChoice`), then the fields
	with what those dates say now (`EventFields`). The page loads the event before it opens the dialog.
-->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { Alert, Button, Modal, P } from "@tingbok/plugin-sdk/ui";
	import { untrack } from "svelte";
	import DatesChoice from "./DatesChoice.svelte";
	import { errorText } from "./errors.ts";
	import EventFields from "./EventFields.svelte";
	import { m } from "./i18n.gen.js";
	import type { CalendarEventScope } from "./types.ts";

	type OwnEventValues = Awaited<
		ReturnType<
			ReturnType<typeof usePluginActions<"builtin:calendar">>["ownEvent"]
		>
	>;

	const {
		sourceKey,
		loaded,
		onclose,
	}: {
		sourceKey: string;
		/** The event as `ownEvent` answers it: as a whole, or the next date of a series. */
		loaded: OwnEventValues;
		/** The dialog was closed; `changed` after the event was changed. */
		onclose: (changed: boolean) => void;
	} = $props();

	const actions = usePluginActions("builtin:calendar");
	const uid = $props.id();

	const { title, dates } = untrack(() => loaded);
	const series = dates.length > 0;
	let scope = $state<CalendarEventScope>(series ? "this" : "all");
	let at = $state(series ? dates[0]!.at : "");
	let values = $state.raw(untrack(() => loaded));
	let fields = $state<ReturnType<typeof EventFields>>();
	let failure = $state("");
	let busy = $state(false);
	let open = $state(true);
	let changed = false;

	const selection = () => ({
		sourceKey,
		scope,
		...(scope === "all" ? {} : { at }),
	});

	/** Shows what the chosen dates say now. */
	async function choose(): Promise<void> {
		failure = "";
		busy = true;
		try {
			values = await actions.ownEvent(selection());
		} catch (error) {
			failure = errorText(error);
		}
		busy = false;
	}

	async function save(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		failure = "";
		const typed = fields!.read();
		if (typed === undefined) return;
		busy = true;
		try {
			await actions.changeEvent({
				...selection(),
				revision: values.revision,
				...typed,
			});
			changed = true;
			open = false;
		} catch (error) {
			failure = errorText(error);
		}
		busy = false;
	}
</script>

<Modal
	bind:open
	title={m.series_change_title({ title })}
	onclose={() => onclose(changed)}
>
	<form id={uid} class="flex flex-col gap-4" onsubmit={save} novalidate>
		{#if series}
			<DatesChoice
				bind:scope
				bind:at
				{dates}
				disabled={busy}
				onchange={choose}
			/>
			{#if scope === "all"}
				<P>{m.series_keep_note()}</P>
			{/if}
		{/if}
		{#if values.timeZone !== undefined}
			<P>{m.form_zone({ zone: values.timeZone })}</P>
		{/if}
		{#key values}
			<EventFields bind:this={fields} {values} single={scope === "this"} />
		{/key}
		{#if failure !== ""}
			<Alert kind="danger">{failure}</Alert>
		{/if}
	</form>
	{#snippet footer()}
		<Button type="submit" form={uid} color="primary" disabled={busy}>
			{m.form_save()}
		</Button>
	{/snippet}
</Modal>
