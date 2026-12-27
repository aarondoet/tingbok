<!--
	The settings of a plugin's rule action, in a rule row of the rules form (see `RuleSettings`). When the plugin
	offers it, the editor also shows what the action would do for a protocol of the type, and tries it out on whoever
	asks (`rulePreview` in the SDK). Needs JavaScript.
-->
<script lang="ts">
	import { onMount } from "svelte";
	import * as v from "valibot";
	import { Button, Field, P, Select } from "@tingbok/plugin-sdk/ui";
	import type { Field as SettingField } from "@tingbok/plugin-sdk/runtime";
	import { m } from "#lib/i18n/generated/messages.js";
	import RuleSettings from "#lib/components/RuleSettings.svelte";
	import { callPluginAction } from "#lib/remote/plugin-actions.remote.ts";
	import {
		type PluginId,
		rulePreview,
		type RulePreviewAnswer,
	} from "@tingbok/plugin-sdk";
	import { DEFAULT_LOCALE } from "#lib/i18n/locales.ts";
	import type { LanguageChoice } from "#lib/components/FieldsEditor.svelte";

	type ProtocolOption = { id: string; slug: string };

	type Props = {
		/** The name of the hidden field that carries the settings, as the form posts it. */
		field: string;
		/** The plugin that declares the action, which runs the preview and the test. */
		plugin: PluginId;
		/** The action's fields, its texts (title and description keys) and its name. */
		fields: SettingField[];
		texts: Record<string, string>;
		/** The settings as stored or as the editor holds them. */
		config: Record<string, unknown>;
		/** The protocols of the type a preview can use. */
		protocols: ProtocolOption[];
		/** The action's name, for the section's heading. */
		label: string;
		/** The names of the plugin's actions that preview and test it, when it has them. */
		preview?: string;
		test?: string;
		/** The meeting type of the rule. */
		typeId: string;
		/** The languages of the instance. */
		languages: LanguageChoice[];
	};
	let {
		field,
		plugin,
		fields,
		texts,
		config = $bindable(),
		protocols,
		label,
		preview,
		test,
		typeId,
		languages,
	}: Props = $props();

	// The preview and the test use the protocol and the language the administrator picks.
	// svelte-ignore state_referenced_locally
	let protocolId = $state(protocols[0]?.id ?? "");
	// svelte-ignore state_referenced_locally
	let locale = $state(languages[0]?.tag ?? DEFAULT_LOCALE);

	// The language of the page, which the list may not hold.
	onMount(() => {
		const own = document.documentElement.lang;
		if (languages.some(({ tag }) => tag === own)) locale = own;
	});

	let answer = $state<RulePreviewAnswer | undefined>();
	let failed = $state(false);

	/** Sends the editor's settings to the plugin's action, and keeps its answer. */
	async function run(name: string) {
		failed = false;
		answer = undefined;
		try {
			answer = v.parse(
				rulePreview.output,
				await callPluginAction({
					plugin,
					name,
					input: {
						typeId,
						protocolId,
						locale,
						config: $state.snapshot(config),
					},
				}),
			);
		} catch {
			failed = true;
		}
	}
</script>

<RuleSettings {field} {label} {fields} {texts} {languages} bind:config>
	{#if preview === undefined && test === undefined}
		<!-- The plugin offers neither. -->
	{:else if protocols.length === 0}
		<P class="text-sm text-muted">{m.meeting_type_rule_no_protocols()}</P>
	{:else}
		<div class="flex flex-wrap items-end gap-2">
			<Field label={m.meeting_type_rule_protocol()}>
				<Select bind:value={protocolId}>
					<!-- v8 ignore start -- generated update check of each option value: the protocol list is loaded once, so an option is never re-rendered with the same value -->
					{#each protocols as protocol (protocol.id)}
						<option value={protocol.id}>{protocol.slug}</option>
					{/each}
					<!-- v8 ignore stop -->
				</Select>
			</Field>
			<Field label={m.meeting_type_rule_locale()}>
				<Select bind:value={locale}>
					{#each languages as language (language.tag)}
						<!-- The value is spread: a plain `value={…}` makes Svelte add a fallback for a missing value, which can never be taken. -->
						<option {...{ value: language.tag }}>{language.label}</option>
					{/each}
				</Select>
			</Field>
			{#if preview !== undefined}
				<Button type="button" onclick={() => run(preview)}>
					{m.meeting_type_rule_preview()}
				</Button>
			{/if}
			{#if test !== undefined}
				<Button type="button" onclick={() => run(test)}>
					{m.meeting_type_rule_test()}
				</Button>
			{/if}
		</div>
	{/if}
	{#if failed}
		<P role="alert">{m.meeting_type_rule_outcome_failed()}</P>
	{:else if answer !== undefined}
		{#if "notice" in answer}
			<P role="status">{answer.notice}</P>
		{:else}
			<div role="status" class="grid gap-1 rounded bg-fg/5 p-1.5">
				{#if answer.title !== undefined}
					<P class="font-medium">{answer.title}</P>
				{/if}
				<pre class="whitespace-pre-wrap text-sm">{answer.text}</pre>
			</div>
		{/if}
	{/if}
</RuleSettings>
