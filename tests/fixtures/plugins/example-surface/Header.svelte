<!-- Adds a line to the header of a protocol's page, below the original. -->
<script lang="ts">
	import type { OverrideProps } from "@tingbok/plugin-sdk";
	import Marker from "./Marker.svelte";

	const { Original, ...props }: OverrideProps<"ProtocolHeader"> = $props();
</script>

<Original {...props} />
<Marker />
