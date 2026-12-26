<!-- A button of the editors' toolbars that inserts a line of text. -->
<script lang="ts">
	import type { EditorToolbarSlotProps } from "@tingbok/plugin-sdk";
	import { m } from "./i18n.gen.js";

	const { Tool, insert, canEdit }: EditorToolbarSlotProps = $props();
</script>

<Tool label={m.tool()} disabled={!canEdit} onclick={() => insert(m.marker())} />
