<!-- Test helper: a plugin's header of a protocol's page that adds a line to the original. -->
<script lang="ts">
	import type { OverrideProps } from "@tingbok/plugin-sdk";

	const { Original, ...props }: OverrideProps<"ProtocolHeader"> = $props();
</script>

<Original {...props} />
<p>Signed by 2 of 3</p>
