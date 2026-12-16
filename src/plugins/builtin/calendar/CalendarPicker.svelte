<!--
	Chooses one calendar the signed-in user may use: their own calendars and the shared ones. A calendar is
	named with its scope in text ("Shared"), not by colour alone. With `writable` only the calendars that receive
	events are offered. Other plugins mount it as `CalendarPicker` from the calendar plugin's exports; when the
	calendar plugin is disabled they do not mount it at all.
-->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { Alert, Field, P, Select } from "@tingbok/plugin-sdk/ui";
	import { onMount } from "svelte";
	import { m } from "./i18n.gen.js";

	/** A calendar as the server lists it to the signed-in user. */
	type PickerCalendar = {
		id: string;
		displayName: string;
		scope: "user" | "shared";
		push: boolean;
		isDefault: boolean;
	};

	let {
		value = $bindable(""),
		label = m.picker_label(),
		writable = true,
		shared = false,
	}: {
		value?: string;
		label?: string;
		writable?: boolean;
		/** Offers the shared calendars only (the events a protocol's block may show and add to). */
		shared?: boolean;
	} = $props();

	const actions = usePluginActions("builtin:calendar");

	let calendars = $state<PickerCalendar[]>([]);
	let loaded = $state(false);
	let failed = $state(false);

	onMount(async () => {
		try {
			const all = (await actions.calendars({})) as PickerCalendar[];
			calendars = all
				.filter((item) => !writable || item.push)
				.filter((item) => !shared || item.scope === "shared");
			const fallback = calendars.find((item) => item.isDefault) ?? calendars[0];
			if (value === "" && fallback !== undefined) value = fallback.id;
		} catch {
			failed = true;
		} finally {
			loaded = true;
		}
	});

	const scopeText = (scope: "user" | "shared") =>
		scope === "shared" ? m.scope_shared() : m.scope_own();
</script>

{#if failed}
	<Alert kind="danger">{m.load_failed()}</Alert>
{:else if loaded && calendars.length === 0}
	<P>{m.picker_none()}</P>
{:else}
	<Field {label}>
		<Select bind:value disabled={!loaded}>
			<!-- v8 ignore start -- generated fallbacks of interpolated names and values: the data is typed and loaded once, so the null path never runs -->
			{#each calendars as calendar (calendar.id)}
				<option value={calendar.id}>
					{calendar.displayName} ({scopeText(calendar.scope)})
				</option>
			{/each}
			<!-- v8 ignore stop -->
		</Select>
	</Field>
{/if}
