<!-- The flag of a todo (or protocol) that is not published yet: an icon and the word, not a colour alone. -->
<script lang="ts">
	import { Badge } from "@tingbok/plugin-sdk/ui";
	import { m } from "./i18n.gen.js";

	const { label = m.draft() }: { label?: string } = $props();
</script>

<Badge color="warning">
	{#snippet icon()}
		<svg aria-hidden="true" viewBox="0 0 16 16" class="fill-current">
			<path d="M11.3 1.7 14.3 4.7 5.5 13.5 2 14l.5-3.5z" />
		</svg>
	{/snippet}
	{label}
</Badge>
