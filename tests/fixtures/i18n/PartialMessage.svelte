<!-- Renders `cta` with only some snippets: tags without one render their children only. -->
<script lang="ts">
	import Message from "../../../packages/plugin-sdk/src/i18n/Message.svelte";
	import { m } from "./generated/messages.js";
	import type { Msg } from "../../../packages/plugin-sdk/src/i18n/types.ts";

	const { locale }: { locale: string } = $props();
	// The component's types require every snippet; this fixture deliberately leaves some out.
	const loose = m.cta as unknown as Msg<{ url: string }>;
</script>

<p><Message message={loose} inputs={{ url: "/x" }} {locale} /></p>
