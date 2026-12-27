<!-- Shows that the plugin's entry of a slot of the todos is rendered, and for which todo. -->
<script lang="ts">
	import { Badge } from "@tingbok/plugin-sdk/ui";
	import { m } from "./i18n.gen.js";

	const { todoId }: { todoId: string } = $props();
</script>

<Badge>{`${m.marker()} ${todoId}`}</Badge>
