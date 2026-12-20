<!-- A page of a plugin's guide (`/docs/plugins/<namespace>/<name>`). -->
<script lang="ts">
	import DocArticle from "#lib/docs/DocArticle.svelte";
	import type { PageProps } from "./$types";

	const { data }: PageProps = $props();
</script>

<DocArticle doc={data.doc} locale={data.i18n.locale} />
