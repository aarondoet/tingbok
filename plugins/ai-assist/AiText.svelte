<!--
	A text written by AI that nobody has checked yet, in the editors' preview and where the protocol is read. The label
	says so in words, never by the colour alone.
-->
<script lang="ts">
	import { readable } from "./block.ts";
	import { m } from "./i18n.gen.js";

	const { body = "" }: { body?: string } = $props();
</script>

<section
	class="space-y-1 rounded border-2 border-dashed border-warning-600 p-2"
	aria-label={m.block_label()}
>
	<p class="text-sm font-medium">{m.block_label()}</p>
	<p class="break-words whitespace-pre-wrap">{readable(body)}</p>
</section>
