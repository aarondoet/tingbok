<!--
	Test helper: a plugin's tools in an editor's toolbar. "Add" is off while the text is read-only, "Force" is
	not, "Mark" is a switch, and "Leave" removes itself.
-->
<script lang="ts">
	import type { EditorToolbarSlotProps } from "@tingbok/plugin-sdk";

	const { Tool, insert, canEdit, editor, protocolId }: EditorToolbarSlotProps =
		$props();
	let marked = $state(false);
	let there = $state(true);
</script>

<Tool
	label="Add"
	disabled={!canEdit}
	onclick={() => insert(`From ${protocolId} in ${editor}`)}
/>
<Tool label="Force" onclick={() => insert("Forced")} />
<Tool label="Mark" pressed={marked} onclick={() => (marked = !marked)} />
{#if there}<Tool label="Leave" onclick={() => (there = false)} />{/if}
