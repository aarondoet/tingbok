<!--
	Renders the open confirmations of `requestConfirmation()` and `confirmSubmit()`. Place it once,
	in the root layout.
-->
<script lang="ts">
	import { pending } from "./confirmations.svelte.ts";
</script>

{#each pending as { id, snippet, args } (id)}
	{@render snippet(args)}
{/each}
