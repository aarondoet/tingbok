<!--
	Renders a component once its code is there. Built by `lazy` (lazy.ts). On the server and while the page
	hydrates, rendering waits for it, so the markup is the same as that of the component itself.
-->
<script lang="ts">
	import type { AnyComponent } from "./runtime.ts";

	type Props = {
		load: () => Promise<AnyComponent>;
		props: Record<string, unknown>;
	};
	const { load, props }: Props = $props();

	const Current = $derived(await load());
</script>

<Current {...props} />
