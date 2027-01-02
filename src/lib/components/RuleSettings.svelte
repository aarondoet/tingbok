<!--
	The settings of a plugin's rule trigger or action, in a rule row of the rules form. They are its own fields (from
	its Valibot schema) and are kept as JSON in a hidden field, `${field}`, which the rules form posts. Without
	JavaScript the field carries the stored settings, so the rule saves as it was.
-->
<script lang="ts">
	import { getContext, onMount, type Snippet } from "svelte";
	import { lazy, RUNTIME_CONTEXT, Slot } from "@tingbok/plugin-sdk/client";
	import { P } from "@tingbok/plugin-sdk/ui";
	import type { Field as SettingField } from "@tingbok/plugin-sdk/runtime";
	import { m } from "#lib/i18n/generated/messages.js";
	import type { ClientRuntime } from "#lib/plugin-runtime/client/runtime.ts";
	import type { LanguageChoice } from "#lib/components/FieldsEditor.svelte";

	const SettingsForm = lazy(
		() => import("#lib/components/on-demand/settings-form.ts"),
	);

	type Props = {
		/** The name of the hidden field that carries the settings, as the form posts it. */
		field: string;
		/** The trigger's or the action's name, for the section's heading. */
		label: string;
		/** Its fields, and its texts (title and description keys). */
		fields: SettingField[];
		texts: Record<string, string>;
		/** The settings as stored or as the editor holds them. */
		config: Record<string, unknown>;
		/** The languages of the instance, for settings with a value per language. */
		languages: LanguageChoice[];
		/** What follows the fields; it is shown with JavaScript only. */
		children?: Snippet;
	};
	let {
		field,
		label,
		fields,
		texts,
		config = $bindable(),
		languages,
		children,
	}: Props = $props();

	// Custom controls of settings fields (`widget`) come from the plugins' client entries.
	const runtime = getContext<ClientRuntime | undefined>(RUNTIME_CONTEXT);

	// The fields need JavaScript: until the page has mounted, only the stored settings are posted.
	let mounted = $state(false);
	onMount(() => {
		mounted = true;
	});
</script>

<fieldset class="grid gap-1.5 rounded border border-control p-1.5">
	<legend class="px-0.5 text-sm font-medium text-fg">
		{m.meeting_type_rule_settings_legend({ action: label })}
	</legend>
	<input type="hidden" name={field} value={JSON.stringify(config)} />
	<noscript>
		<P role="note">{m.meeting_type_rule_settings_noscript()}</P>
	</noscript>
	<div class="grid gap-2" hidden={!mounted}>
		<SettingsForm
			embedded
			{fields}
			values={$state.snapshot(config)}
			secrets={[]}
			{languages}
			text={(key) => texts[key] ?? key}
			onchange={(draft) => (config = draft)}
			widgets={runtime?.settingWidgets() ?? []}
		>
			{#snippet widget(name, props)}
				<Slot name={`settings.widget:${name}`} props={{ ...props }} />
			{/snippet}
		</SettingsForm>
		{@render children?.()}
	</div>
</fieldset>
