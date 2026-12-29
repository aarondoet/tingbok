<!-- Passages of a transcript, each with the time in its recording. -->
<script lang="ts">
	import { clock } from "./transcript.ts";

	const { passages }: { passages: { id: string; at: number; text: string }[] } =
		$props();
</script>

<ol class="space-y-1">
	{#each passages as { id, at, text } (id)}
		<li>
			<span class="text-xs text-muted">{clock(at)}</span>
			<span class="block break-words">{text}</span>
		</li>
	{/each}
</ol>
