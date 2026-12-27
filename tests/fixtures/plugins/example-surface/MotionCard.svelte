<!-- Keeps a motion as it is: another plugin's component with something around it. -->
<script lang="ts">
	import type { OverrideProps } from "@tingbok/plugin-sdk";
	import type {} from "../../../../src/plugins/builtin/motions/types.ts";

	const { Original, ...props }: OverrideProps<"builtin:motions/MotionCard"> =
		$props();
</script>

<Original {...props} />
