<script lang="ts">
	import { browser } from "$app/env";
	import { Confirmations, ToastRegion } from "@tingbok/plugin-sdk/ui";
	import "../app.css";
	import LanguagePicker from "#lib/components/LanguagePicker.svelte";
	import ThemeToggle from "#lib/components/ThemeToggle.svelte";
	import { isRtl, setContextProvider } from "#lib/i18n/runtime.ts";
	import type { LayoutProps } from "./$types";

	const { data, children }: LayoutProps = $props();

	// In the browser, messages take the locale from the page data. The server takes it from the
	// request, so the provider must not be replaced there.
	if (browser) {
		setContextProvider(() => ({ ...data.i18n, timeZone: data.timeZone }));
	}

	// The server writes lang and dir into the page; after a client-side change they follow here.
	$effect(() => {
		const { locale } = data.i18n;
		document.documentElement.lang = locale;
		document.documentElement.dir = isRtl(locale) ? "rtl" : "ltr";
	});
</script>

{@render children()}

<footer>
	<LanguagePicker languages={data.languages} current={data.i18n.locale} />
	<ThemeToggle />
</footer>
<ToastRegion />
<Confirmations />
