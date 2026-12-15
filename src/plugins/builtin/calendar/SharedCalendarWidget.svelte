<!--
	The control of a meeting type's shared calendar setting (a text field that holds a calendar id): the shared
	calendars that receive events, with "None" first. The choice is reported only after the list has loaded, and an
	empty choice stores an empty text. Needs JavaScript.
-->
<script lang="ts">
	import type { SettingWidgetProps } from "@tingbok/plugin-sdk";
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { Alert, Field, Select } from "@tingbok/plugin-sdk/ui";
	import { onMount, untrack } from "svelte";
	import { errorText } from "./errors.ts";
	import { m } from "./i18n.gen.js";

	const { value, label, hint, error, onchange }: SettingWidgetProps = $props();
	const actions = usePluginActions("builtin:calendar");

	type Receiver = { id: string; displayName: string };

	let receivers = $state<Receiver[]>([]);
	let selected = $state("");
	let ready = $state(false);
	let failure = $state("");

	onMount(async () => {
		try {
			const accounts = (await actions.sharedAccounts({})) as {
				calendars: { id: string; displayName: string; push: boolean }[];
			}[];
			receivers = accounts
				.flatMap((account) => account.calendars)
				.filter((calendar) => calendar.push)
				.map((calendar) => ({
					id: calendar.id,
					displayName: calendar.displayName,
				}));
			selected = untrack(() => value);
		} catch (caught) {
			failure = errorText(caught);
		} finally {
			ready = true;
		}
	});

	$effect(() => {
		const next = selected;
		if (ready && next !== untrack(() => value)) onchange(next);
	});
</script>

<Field {label} {hint} {error}>
	<Select bind:value={selected} disabled={!ready}>
		<option value="">{m.admin_shared_calendar_none()}</option>
		<!-- v8 ignore start -- generated fallbacks of interpolated names and values: the data is typed and loaded once, so the null path never runs -->
		{#each receivers as calendar (calendar.id)}
			<option value={calendar.id}>{calendar.displayName}</option>
		{/each}
		<!-- v8 ignore stop -->
	</Select>
</Field>
{#if failure}
	<Alert kind="danger">{failure}</Alert>
{:else if ready && receivers.length === 0}
	<p>{m.admin_shared_none()}</p>
{/if}
