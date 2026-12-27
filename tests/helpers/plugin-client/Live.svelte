<!-- Test helper: listens to a live topic through useLive and shows whether changes arrive. -->
<script lang="ts">
	import { useLive } from "@tingbok/plugin-sdk/client";

	const {
		params,
		onchange,
	}: {
		params: { id: string } | (() => { id: string } | undefined);
		onchange: () => unknown;
	} = $props();

	// svelte-ignore state_referenced_locally
	const live = useLive("example:live/item" as never, params as never, () =>
		onchange(),
	);
</script>

<p>{live.connected ? "connected" : "not connected"}</p>
