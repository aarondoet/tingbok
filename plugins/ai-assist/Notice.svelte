<!-- The notice of the administrators, as they typed it, before something is sent to a service. -->
<script lang="ts">
	import { m } from "./i18n.gen.js";

	const { text }: { text: string } = $props();
</script>

<section class="space-y-1" aria-label={m.notice_title()}>
	<p class="text-sm font-medium">{m.notice_title()}</p>
	<p
		class="rounded border border-border p-2 text-sm break-words whitespace-pre-wrap"
	>
		{text}
	</p>
</section>
