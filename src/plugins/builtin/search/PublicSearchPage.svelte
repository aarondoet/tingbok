<!--
	The anonymous search page on public pages: the same form and results, limited to the public entries the
	server flags for visitors. Its form is a plain GET, so it works without JavaScript.
-->
<script lang="ts">
	import SearchPage from "./SearchPage.svelte";
	import type { SearchPageData } from "./page.ts";

	const { data }: { data: SearchPageData } = $props();
</script>

<SearchPage {data} anonymous />
