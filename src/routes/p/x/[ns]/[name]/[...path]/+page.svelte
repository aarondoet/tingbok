<script lang="ts">
	import PluginPage from "#lib/plugin-runtime/client/PluginPage.svelte";
	import type { PageProps } from "./$types";

	const { data }: PageProps = $props();
</script>

<PluginPage segments={data.segments} pageData={data.pageData} />
