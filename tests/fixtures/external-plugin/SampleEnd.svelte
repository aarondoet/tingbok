<!-- What another plugin would add to the slot of the sample page. -->
<script lang="ts">
	import { P } from "@tingbok/plugin-sdk/ui";
	import { m } from "./i18n.gen.js";

	const { page }: { page: number } = $props();
</script>

<P data-page={page}>{m.description()}</P>
