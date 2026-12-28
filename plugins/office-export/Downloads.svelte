<!-- The downloads for Word and LibreOffice, beside the app's PDF. Plain links, so they work without JavaScript. -->
<script lang="ts">
	import type { SlotProps } from "@tingbok/plugin-sdk";
	import { A } from "@tingbok/plugin-sdk/ui";
	import { downloadPath, type Format, FORMATS } from "./formats.ts";
	import { m } from "./i18n.gen.js";

	const { slug, canReadInternal }: SlotProps["protocol.downloads"] = $props();

	const LABELS = {
		docx: { public: m.download_docx, internal: m.download_docx_internal },
		odt: { public: m.download_odt, internal: m.download_odt_internal },
	} satisfies Record<Format, unknown>;
</script>

{#each FORMATS as format (format)}
	<A standalone href={downloadPath(slug, format)}>{LABELS[format].public()}</A>
	{#if canReadInternal}
		<A standalone href={downloadPath(slug, format, true)}>
			{LABELS[format].internal()}
		</A>
	{/if}
{/each}
