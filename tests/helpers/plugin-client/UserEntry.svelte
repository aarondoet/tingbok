<!-- Test helper: a plugin's entry of the user menu, as the `nav.user` slot asks for it. -->
<script lang="ts">
	import type { UserMenuSlotProps } from "@tingbok/plugin-sdk";

	const { Item }: UserMenuSlotProps = $props();
</script>

<Item href="/plugins/acme/tokens">API tokens</Item>
