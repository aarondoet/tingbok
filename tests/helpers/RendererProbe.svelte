<!-- Test-only: a plugin block renderer that shows what the preview hands it. -->
<script lang="ts">
	type Props = {
		lang: string;
		source: string;
		attributes: Readonly<Record<string, unknown>>;
		body: string;
	};

	let { lang, source, attributes, body }: Props = $props();
</script>

<p data-probe>{lang}|{String(attributes.status)}|{body}|{source}</p>
