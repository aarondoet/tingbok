<!--
	The language picker: a plain form post, with or without JavaScript. The browser loads the page
	the server renders in the new language (a full page load), because the browser holds message
	texts only for the current language. Lists every available language with its coverage.
-->
<script lang="ts">
	import { m } from "#lib/i18n/generated/messages.js";
	import { setLocale } from "#lib/remote/locale.remote.ts";

	type Props = {
		languages: { locale: string; label: string; disabled?: boolean }[];
		current: string;
	};
	const { languages, current }: Props = $props();
	const id = $props.id();
	const field = setLocale.fields.locale;
</script>

<form method={setLocale.method} action={setLocale.action}>
	<label for="{id}-locale">{m.language_picker_label()}</label>
	<select id="{id}-locale" {...field.as("select")}>
		{#each languages as { locale, label, disabled } (locale)}
			<option value={locale} selected={locale === current} {disabled}>
				{label}
			</option>
		{/each}
	</select>
	<button>{m.language_picker_submit()}</button>
	{#each field.issues() ?? [] as issue (issue.message)}
		<p role="alert">{issue.message}</p>
	{/each}
</form>
