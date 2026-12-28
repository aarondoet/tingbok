<!-- The button of the visual editor's toolbar that asks for a suggestion. -->
<script lang="ts">
	import type { EditorToolbarSlotProps } from "@tingbok/plugin-sdk";
	import { m } from "./i18n.gen.js";
	import { requests } from "./requests.js";

	const { Tool, editor, canEdit, protocolId }: EditorToolbarSlotProps =
		$props();
</script>

{#if editor === "visual"}
	<Tool
		label={m.ask()}
		disabled={!canEdit}
		onclick={() => requests.dispatchEvent(new Event(protocolId))}
	/>
{/if}
