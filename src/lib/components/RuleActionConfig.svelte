<!--
	The settings of a plugin's rule action, in a rule row of the rules form (see `RuleSettings`). With JavaScript the
	editor also previews the rule's mail for a protocol of the type, and sends a test of it to the signed-in
	administrator.
-->
<script lang="ts">
	import * as v from "valibot";
	import { Button, Field, P, Select } from "@tingbok/plugin-sdk/ui";
	import type { Field as SettingField } from "@tingbok/plugin-sdk/runtime";
	import { m } from "#lib/i18n/generated/messages.js";
	import RuleSettings from "#lib/components/RuleSettings.svelte";
	import { callPluginAction } from "#lib/remote/plugin-actions.remote.ts";
	import type { PluginId } from "@tingbok/plugin-sdk";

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
	};
	let {
		field,
		plugin,
		fields,
		texts,
		config = $bindable(),
		protocols,
		label,
	}: Props = $props();

	// The preview and the test use the protocol and the language the administrator picks.
	// svelte-ignore state_referenced_locally
	let protocolId = $state(protocols[0]?.id ?? "");
	let locale = $state<"en" | "de">("en");

	const NOTICES = [
		"invalid-config",
		"not-found",
		"no-template",
		"queued",
		"no-address",
	] as const;
	type Notice = (typeof NOTICES)[number];

	// `ok` carries the rendered mail; every other outcome is a notice about why nothing was rendered or sent.
	const OutcomeOutput = v.union([
		v.object({
			outcome: v.literal("ok"),
			subject: v.string(),
			body: v.string(),
		}),
		v.object({ outcome: v.picklist(NOTICES) }),
	]);
	type Outcome = v.InferOutput<typeof OutcomeOutput>;
	let outcome = $state<Outcome | undefined>(undefined);
	let failed = $state(false);

	/** Sends the editor's settings to the plugin's preview or test action, and keeps its answer. */
	async function run(name: "previewRule" | "testRule") {
		failed = false;
		try {
			const answer = await callPluginAction({
				plugin,
				name,
				input: { protocolId, locale, config: $state.snapshot(config) },
			});
			const parsed = v.safeParse(OutcomeOutput, answer);
			outcome = parsed.success ? parsed.output : undefined;
			failed = !parsed.success;
		} catch {
			outcome = undefined;
			failed = true;
		}
	}

	function noticeText(notice: Notice): string {
		switch (notice) {
			case "invalid-config":
				return m.meeting_type_rule_outcome_invalid_config();
			case "not-found":
				return m.meeting_type_rule_outcome_not_found();
			case "no-template":
				return m.meeting_type_rule_outcome_no_template();
			case "queued":
				return m.meeting_type_rule_outcome_queued();
			case "no-address":
				return m.meeting_type_rule_outcome_no_address();
		}
	}
</script>

<RuleSettings {field} {label} {fields} {texts} bind:config>
	{#if protocols.length === 0}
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
					<option value="en">{m.meeting_type_rule_locale_en()}</option>
					<option value="de">{m.meeting_type_rule_locale_de()}</option>
				</Select>
			</Field>
			<Button type="button" onclick={() => run("previewRule")}>
				{m.meeting_type_rule_preview()}
			</Button>
			<Button type="button" onclick={() => run("testRule")}>
				{m.meeting_type_rule_test()}
			</Button>
		</div>
	{/if}
	{#if failed}
		<P role="alert">{m.meeting_type_rule_outcome_failed()}</P>
	{:else if outcome !== undefined}
		{#if outcome.outcome === "ok"}
			<div role="status" class="grid gap-1 rounded bg-fg/5 p-1.5">
				<P class="font-medium">
					{m.meeting_type_rule_preview_subject({
						subject: outcome.subject,
					})}
				</P>
				<pre class="whitespace-pre-wrap text-sm">{outcome.body}</pre>
			</div>
		{:else}
			<P role="status">{noticeText(outcome.outcome)}</P>
		{/if}
	{/if}
</RuleSettings>
