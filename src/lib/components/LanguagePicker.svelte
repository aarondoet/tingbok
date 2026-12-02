<!--
	The language picker: a plain form that works without JavaScript. Lists every available language
	with its coverage.
-->
<script lang="ts">
	import { m } from "#lib/i18n/generated/messages.js";
	import { setLocale } from "#lib/remote/locale.remote.ts";
	import { LocaleChoice } from "#lib/remote/locale.schema.ts";

	type Props = {
		languages: { locale: string; label: string }[];
		current: string;
	};
	const { languages, current }: Props = $props();
	const id = $props.id();
	const picker = setLocale.preflight(LocaleChoice);
	const field = picker.fields.locale;
</script>

<form {...picker}>
	<label for="{id}-locale">{m.language_picker_label()}</label>
	<select id="{id}-locale" {...field.as("select")}>
		{#each languages as { locale, label } (locale)}
			<option value={locale} selected={locale === current}>{label}</option>
		{/each}
	</select>
	<button>{m.language_picker_submit()}</button>
	{#each field.issues() ?? [] as issue (issue.message)}
		<p role="alert">{issue.message}</p>
	{/each}
</form>
