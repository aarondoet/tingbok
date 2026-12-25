<!--
	The plugin's section of the meeting type form: the shared calendar that receives the type's events. It sits
	inside the core form and registers its save with it, so the type's Save button saves the section after the type
	itself. Needs JavaScript, and shows nothing without it.
-->
<script lang="ts">
	import type { TypeFormSectionProps } from "@tingbok/plugin-sdk";
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { Alert, P } from "@tingbok/plugin-sdk/ui";
	import { onMount } from "svelte";
	import { errorText } from "./errors.ts";
	import { m } from "./i18n.gen.js";
	import SharedCalendarWidget from "./SharedCalendarWidget.svelte";

	const { typeId, registerSave }: TypeFormSectionProps = $props();

	const actions = usePluginActions("builtin:calendar");

	let phase = $state<"loading" | "failed" | "ready" | undefined>();
	let sharedCalendarId = $state("");
	let saved = $state(false);
	let failure = $state("");

	onMount(async () => {
		phase = "loading";
		try {
			({ sharedCalendarId } = await actions.typeSettings({ typeId }));
			phase = "ready";
		} catch {
			phase = "failed";
		}
	});

	/** Saves the section; reports whether it was saved. Called by the form after the type was saved. */
	async function save(): Promise<boolean> {
		saved = false;
		failure = "";
		try {
			await actions.saveTypeSettings({ typeId, sharedCalendarId });
			saved = true;
		} catch (caught) {
			failure = errorText(caught);
		}
		return saved;
	}

	// Registered only once the settings have loaded: saving earlier would clear the stored calendar.
	$effect(() => (phase === "ready" ? registerSave(save) : undefined));
</script>

{#if phase !== undefined}
	<fieldset class="space-y-2">
		<legend class="font-medium">{m.title()}</legend>
		{#if phase === "failed"}
			<Alert kind="danger">{m.type_settings_load_failed()}</Alert>
		{:else if phase === "loading"}
			<P role="status">{m.type_settings_loading()}</P>
		{:else}
			<SharedCalendarWidget
				value={sharedCalendarId}
				label={m.setting_shared_calendar()}
				hint={m.type_settings_hint()}
				onchange={(value) => (sharedCalendarId = value)}
			/>
			{#if saved}
				<P role="status">{m.type_settings_saved()}</P>
			{:else if failure}
				<Alert kind="danger">{failure}</Alert>
			{/if}
		{/if}
	</fieldset>
{/if}
