<!--
	A plugin's page (`ctx.ui.route`), rendered in its plugin's scope. The route's load checks that the
	page exists; without a client runtime, or without a match, nothing renders.
-->
<script lang="ts">
	import { getContext } from "svelte";
	import { RUNTIME_CONTEXT } from "@tingbok/plugin-sdk/client";
	import { PluginScope } from "@tingbok/plugin-sdk/client";
	import type { ClientRuntime } from "./runtime.ts";

	const { segments, pageData }: { segments: string[]; pageData?: unknown } =
		$props();

	const runtime = getContext<ClientRuntime | undefined>(RUNTIME_CONTEXT);
	const found = $derived(runtime?.match(segments));
</script>

{#if found}
	{const Page = $derived(found.page)}
	<PluginScope plugin={found.plugin}>
		<Page params={found.params} data={pageData} />
	</PluginScope>
{/if}
