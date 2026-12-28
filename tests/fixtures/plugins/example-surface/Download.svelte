<!-- Shows that the plugin's download stands beside those of the app, and for which protocol. -->
<script lang="ts">
	import { A } from "@tingbok/plugin-sdk/ui";
	import { m } from "./i18n.gen.js";

	const { slug }: { slug: string } = $props();
</script>

<A standalone href={`/x/example/surface?download=${slug}`}>{m.download()}</A>
