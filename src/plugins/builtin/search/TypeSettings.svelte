<!--
	The plugin's section of the meeting type form: the language the type's texts are searched in. It sits inside the
	core form, so it has no form of its own and no named field, and registers its save with the form, which calls it
	after the type itself was saved. Needs JavaScript, and shows nothing without it.
-->
<script lang="ts">
	import type { TypeFormSectionProps } from "@tingbok/plugin-sdk";
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { Alert, Field, P, Select } from "@tingbok/plugin-sdk/ui";
	import { onMount } from "svelte";
	import { m } from "./i18n.gen.js";
	import type { SearchLanguage } from "./language.ts";

	const { typeId, registerSave }: TypeFormSectionProps = $props();

	const actions = usePluginActions("builtin:search");
	const names = {
		german: m.language_german,
		english: m.language_english,
		simple: m.language_simple,
	};

	let phase = $state<"loading" | "failed" | "ready" | undefined>();
	let outcome = $state<"saved" | "failed" | undefined>();
	let defaultLanguage = $state<SearchLanguage>("english");
	/** Empty for the instance's default. */
	let language = $state<SearchLanguage | "">("");

	onMount(async () => {
		phase = "loading";
		try {
			const stored = await actions.typeSettings({ typeId });
			defaultLanguage = stored.defaultLanguage;
			language = stored.language ?? "";
			phase = "ready";
		} catch {
			phase = "failed";
		}
	});

	/** Saves the section; reports whether it was saved. Called by the form after the type was saved. */
	async function save(): Promise<boolean> {
		outcome = undefined;
		try {
			await actions.saveTypeSettings({
				typeId,
				...(language !== "" && { language }),
			});
			outcome = "saved";
		} catch {
			outcome = "failed";
		}
		return outcome === "saved";
	}

	// Registered only once the settings have loaded: saving earlier would overwrite them with blanks.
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
			<Field label={m.setting_language()} hint={m.type_language_hint()}>
				<Select bind:value={language}>
					<option value="">
						{m.type_language_default({ language: names[defaultLanguage]() })}
					</option>
					<option value="german">{m.language_german()}</option>
					<option value="english">{m.language_english()}</option>
					<option value="simple">{m.language_simple()}</option>
				</Select>
			</Field>
			{#if outcome === "saved"}
				<P role="status">{m.type_settings_saved()}</P>
			{:else if outcome === "failed"}
				<Alert kind="danger">{m.type_settings_save_failed()}</Alert>
			{/if}
		{/if}
	</fieldset>
{/if}
