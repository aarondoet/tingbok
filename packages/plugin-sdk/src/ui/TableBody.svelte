<!-- The body rows of a `Table`. -->
<script lang="ts">
	import type { Snippet } from "svelte";
	import type { HTMLAttributes } from "svelte/elements";

	type Props = HTMLAttributes<HTMLTableSectionElement> & { children: Snippet };
	const { class: className, children, ...rest }: Props = $props();
</script>

<tbody class={className} {...rest}>
	{@render children()}
</tbody>
