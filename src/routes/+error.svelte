<!--
	The error page (404, 403, 500 and any other status), in the app's frame and the page's language.
	It shows no error details: those go to the log.
-->
<script lang="ts">
	import { A, Heading, P } from "@tingbok/plugin-sdk/ui";
	import { resolve } from "$app/paths";
	import { page } from "$app/state";
	import AppFrame from "#lib/components/AppFrame.svelte";
	import { errorTexts } from "#lib/errors.ts";
	import { m } from "#lib/i18n/generated/messages.js";
	import type { LayoutData } from "./$types";

	// An error page always renders inside the root layout, whose data it has.
	const data = $derived(page.data as LayoutData);
	const texts = $derived(errorTexts(page.status));
</script>

<AppFrame
	title={texts.title()}
	siteName={data.siteName}
	pathname={page.url.pathname}
	search={page.url.search}
	user={data.user}
	adminSections={data.adminSections}
	version={data.version}
	languages={data.languages}
	locale={data.i18n.locale}
>
	<div class="flex flex-col gap-1">
		<P class="text-sm text-muted">
			{m.error_status({ status: String(page.status) })}
		</P>
		<Heading level={1}>{texts.title()}</Heading>
		<P>{texts.text()}</P>
		<P><A standalone href={resolve("/(app)")}>{m.error_home()}</A></P>
	</div>
</AppFrame>
