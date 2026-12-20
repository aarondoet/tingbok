<!-- A page of the documentation (`/docs/<page>`). -->
<script lang="ts">
	import DocArticle from "#lib/docs/DocArticle.svelte";
	import type { PageProps } from "./$types";

	const { data }: PageProps = $props();
</script>

<DocArticle doc={data.doc} locale={data.i18n.locale} />
