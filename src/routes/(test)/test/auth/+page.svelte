<script lang="ts">
	import { whoami } from "./whoami.remote.ts";
</script>

<main>
	<svelte:boundary>
		{const user = $derived(await whoami())}
		<p data-testid="whoami">{user.name} {user.email}</p>
		<p data-testid="whoami-groups">{user.groups.join(",")}</p>
		{#snippet failed(error)}
			<p data-testid="whoami-error">
				{(error as { status?: number }).status ?? "unknown"}
			</p>
		{/snippet}
	</svelte:boundary>
</main>
