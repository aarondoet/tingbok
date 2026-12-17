<!--
	The search field of the public header. It is offered when anonymous search is on and at least one meeting type
	allows anonymous reading; the field submits to the public search page. The availability is asked for once the
	page runs, so without JavaScript the field is not offered (the public search page itself still works).
-->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { onMount } from "svelte";
	import SearchField from "./SearchField.svelte";

	const actions = usePluginActions("builtin:search");
	let offered = $state(false);

	onMount(async () => {
		try {
			offered = (await actions.availability({})).anonymous;
		} catch {
			offered = false;
		}
	});
</script>

{#if offered}
	<SearchField action="/p/x/builtin/search" />
{/if}
