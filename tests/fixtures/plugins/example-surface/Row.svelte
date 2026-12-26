<!-- Keeps the row of the protocol list as it is: the smallest override. -->
<script lang="ts">
	import type { OverrideProps } from "@tingbok/plugin-sdk";

	const { Original, ...props }: OverrideProps<"ProtocolRow"> = $props();
</script>

<Original {...props} />
