<!--
	The search field of the navigation (and of the public header): a GET form that opens the search page
	with the text, so it works without JavaScript.
-->
<script lang="ts">
	import { Button, Input } from "@tingbok/plugin-sdk/ui";
	import { m } from "./i18n.gen.js";

	// Slot components receive no props, so the field opens the signed-in search page.
	const {
		action = "/x/builtin/search",
		label,
	}: { action?: string; label?: string } = $props();
	// Unique per instance: the field renders in more than one place on a page (the bar and the menu).
	const id = $props.id();
</script>

<form
	role="search"
	aria-label={label ?? m.field_query()}
	class="flex items-center gap-2"
	method="get"
	{action}
>
	<label class="sr-only" for="{id}-q">{label ?? m.field_query()}</label>
	<Input id="{id}-q" name="q" type="search" maxlength={200} />
	<Button type="submit">{m.submit()}</Button>
</form>
