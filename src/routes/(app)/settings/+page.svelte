<script lang="ts">
	import { Heading, P } from "@tingbok/plugin-sdk/ui";
	import { m } from "#lib/i18n/generated/messages.js";
	import LanguagePicker from "#lib/components/LanguagePicker.svelte";
	import Slot from "#lib/plugin-runtime/client/Slot.svelte";
	import type { PageProps } from "./$types";

	const { data }: PageProps = $props();
</script>

<div class="flex flex-col gap-2">
	<Heading level={1}>{m.settings_title()}</Heading>
	<P class="max-w-prose">{m.settings_intro()}</P>
	<LanguagePicker languages={data.languages} current={data.currentLocale} />
	<Slot name="settings.user" />
</div>
