<!-- Test-only: links to a page whose chunk (and messages) load on client-side navigation. -->
<script lang="ts">
	import { resolve } from "$app/paths";
	import { m } from "#lib/i18n/generated/messages.js";
</script>

<main>
	<a href={resolve("/(test)/test/i18n/lazy")} data-sveltekit-preload-data="off">
		{m.language_picker_label()}
	</a>
</main>
