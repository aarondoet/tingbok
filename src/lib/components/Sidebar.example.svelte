<!-- Gallery: a sidebar with the section's own links. -->
<script lang="ts">
	import { A } from "@tingbok/plugin-sdk/ui";
	import Sidebar from "./Sidebar.svelte";
</script>

<Sidebar label="Administration" class="w-48">
	<A standalone href="#types">Meeting types</A>
	<A standalone href="#plugins">Plugins</A>
</Sidebar>
