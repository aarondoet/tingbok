<!--
	The preview of a block without a plugin renderer (SPEC 4.4): its type's name and its body as monospace
	text.
-->
<script lang="ts">
	import { m } from "#lib/i18n/generated/messages.js";

	type Props = {
		lang: string;
		body: string;
	};

	let { lang, body }: Props = $props();
</script>

<p class="preview-block-label">{m.preview_block({ lang })}</p>
<pre class="preview-pre">{body}</pre>

<style>
	.preview-pre {
		white-space: pre-wrap;
		font-family: ui-monospace, monospace;
		font-size: 0.875rem;
	}
</style>
