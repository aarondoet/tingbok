<!-- Who filed a motion: chips for the people the registry knows, the written text for the others. -->
<script lang="ts">
	import { usePluginAccess } from "@tingbok/plugin-sdk/client";
	import type { ProposerDto } from "./actions.ts";
	import { m } from "./i18n.gen.js";

	const { proposers }: { proposers: readonly ProposerDto[] } = $props();

	const access = usePluginAccess();
	const PersonChip = $derived(access.get("builtin:people")?.PersonChip);
</script>

{#if proposers.length > 0}
	<div class="flex flex-wrap items-center gap-2">
		<span class="font-medium">{m.proposers_label()}</span>
		<ul class="flex flex-wrap gap-2">
			{#each proposers as proposer (proposer.written)}
				<li>
					{#if proposer.person && PersonChip}
						<PersonChip
							person={{
								...proposer.person,
								displayName: proposer.person.name,
							}}
						/>
					{:else}
						{proposer.written}
					{/if}
				</li>
			{/each}
		</ul>
	</div>
{/if}
