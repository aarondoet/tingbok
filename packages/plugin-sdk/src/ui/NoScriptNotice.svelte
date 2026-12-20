<!--
	The notice on a page that needs JavaScript (an editor, an admin console, a picker): rendered in
	`<noscript>`, so only browsers without JavaScript show it. It says that the page needs JavaScript
	and, with `href`, links to the read-only view of the same content. Place it at the top of the
	page's main content; the page must not depend on JavaScript for anything else it shows.
-->
<script lang="ts">
	import readOnlyMessage from "virtual:i18n/m/ui_noscript_read_only";
	import textMessage from "virtual:i18n/m/ui_noscript_text";
	import titleMessage from "virtual:i18n/m/ui_noscript_title";
	import A from "./A.svelte";
	import Alert from "./Alert.svelte";

	type Props = {
		/** The read-only view of this page's content, where one exists. */
		href?: string;
		class?: string;
	};
	const { href, class: className }: Props = $props();
</script>

<noscript>
	<Alert kind="warning" title={titleMessage()} class={className}>
		<p>{textMessage()}</p>
		{#if href}<p><A standalone {href}>{readOnlyMessage()}</A></p>{/if}
	</Alert>
</noscript>
