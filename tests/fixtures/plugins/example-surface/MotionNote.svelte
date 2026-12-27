<!-- Shows that the plugin's entry of a slot of the motions is rendered, and for which motion. -->
<script lang="ts">
	import { Badge } from "@tingbok/plugin-sdk/ui";
	import { m } from "./i18n.gen.js";

	const { motionId }: { motionId?: string } = $props();
</script>

<Badge>{`${m.marker()} ${motionId ?? ""}`}</Badge>
