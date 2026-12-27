<!-- What was changed about a todo outside of its protocols, oldest first: when, by whom and to what. -->
<script lang="ts">
	import { m } from "./i18n.gen.js";
	import { changeLines, moment } from "./labels.ts";
	import type { ChangeDto } from "./server.ts";

	const { changes }: { changes: readonly ChangeDto[] } = $props();
</script>

<ol class="space-y-2 text-sm">
	{#each changes as change, index (index)}
		<li class="border-s-2 border-border ps-2">
			<p class="flex flex-wrap gap-x-2">
				<span>{m.change_at({ at: moment(change.at) })}</span>
				{#if change.by}<span class="font-medium">{change.by}</span>{/if}
				{#if change.plugin}
					<span>{m.change_through({ plugin: change.plugin })}</span>
				{/if}
			</p>
			{#each changeLines(change) as line (line)}<p>{line}</p>{/each}
		</li>
	{/each}
</ol>
