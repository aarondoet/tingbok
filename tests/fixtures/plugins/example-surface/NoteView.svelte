<!-- The sample's block where a protocol is read, with what its server entry loaded for the reader. -->
<script lang="ts">
	import type { BlockViewProps } from "@tingbok/plugin-sdk";
	import { P } from "@tingbok/plugin-sdk/ui";
	import type { NoteViewData } from "./block.ts";
	import { m } from "./i18n.gen.js";

	const { body, data }: BlockViewProps<NoteViewData> = $props();
</script>

<P>{body}</P>
{#if data.title}
	<P>{m.note_of({ title: data.title })}</P>
{/if}
