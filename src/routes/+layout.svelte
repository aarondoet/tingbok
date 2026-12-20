<script lang="ts">
	import { onMount, setContext, untrack } from "svelte";
	import { browser } from "$app/env";
	import { RUNTIME_CONTEXT } from "@tingbok/plugin-sdk/client";
	import { Confirmations, ToastRegion } from "@tingbok/plugin-sdk/ui";
	import "../app.css";
	import { page } from "$app/state";
	import SeoHead from "#lib/components/SeoHead.svelte";
	import { isRtl, setContextProvider } from "#lib/i18n/runtime.ts";
	import { Availability } from "#lib/plugin-runtime/client/availability.svelte.ts";
	import { reloadIfStale } from "#lib/plugin-runtime/client/epoch.ts";
	import { runtimeFor } from "#lib/plugin-runtime/client/load.ts";
	import {
		clientSyntaxRegistry,
		CLAIMS_CONTEXT,
		clientFrontMatterClaims,
		SYNTAX_CONTEXT,
	} from "#lib/plugin-runtime/client/syntax.ts";
	import type { LayoutProps } from "./$types";

	const { data, children }: LayoutProps = $props();

	// The client runtime of the enabled plugins: one per render (per request on the server), so no
	// registration is shared between requests.
	// The availability answers of the signed-in user, updated on every navigation (see `Availability`).
	const availability = new Availability(untrack(() => data.availability));
	$effect(() => {
		availability.set(data.availability);
	});
	setContext(RUNTIME_CONTEXT, runtimeFor(data.plugins, availability));
	// The syntax registry of the same plugins: the editors parse with the blocks the plugins contribute.
	setContext(SYNTAX_CONTEXT, clientSyntaxRegistry(data.plugins));
	setContext(CLAIMS_CONTEXT, clientFrontMatterClaims(data.plugins));

	// The epoch the runtime was built for. An enable, disable or purge on any instance raises it; the
	// next navigation that finds a newer one reloads the page, so the plugins that run match the
	// enablement. Nothing else reloads the page.
	const loadedEpoch = untrack(() => data.epoch);
	$effect(() => {
		reloadIfStale(loadedEpoch, data.epoch, window.location);
	});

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

	// Marks the page as hydrated: its event handlers are attached. The e2e tests wait for it before
	// they use behaviour that needs JavaScript.
	onMount(() => {
		document.documentElement.dataset.hydrated = "";
	});
</script>

<!-- The head of the page: the child's (public pages) or the site's, noindex. -->
<SeoHead seo={page.data.seo ?? data.seo} />
<!-- App pages get their frame from (app)/+layout.svelte, error pages from +error.svelte. -->
{@render children()}
<ToastRegion />
<Confirmations />
