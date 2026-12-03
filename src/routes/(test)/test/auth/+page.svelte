<script lang="ts">
	import { whoami } from "./whoami.remote.ts";
</script>

<main>
	<svelte:boundary>
		{@const user = await whoami()}
		<p data-testid="whoami">{user.name} {user.email}</p>
		{#snippet failed(error)}
			<p data-testid="whoami-error">
				{(error as { status?: number }).status ?? "unknown"}
			</p>
		{/snippet}
	</svelte:boundary>
</main>
