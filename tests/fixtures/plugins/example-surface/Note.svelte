<!-- A note of the notes page, which other plugins may replace. -->
<script lang="ts">
	import { P } from "@tingbok/plugin-sdk/ui";
	import type { NoteProps } from "./types.ts";

	const { text }: NoteProps = $props();
</script>

<P>{text}</P>
