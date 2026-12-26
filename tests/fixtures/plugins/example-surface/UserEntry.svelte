<!-- An entry of the user menu, rendered with the component the host hands over. -->
<script lang="ts">
	import type { UserMenuSlotProps } from "@tingbok/plugin-sdk";
	import { m } from "./i18n.gen.js";

	const { Item }: UserMenuSlotProps = $props();
</script>

<Item href="/">{m.marker()}</Item>
