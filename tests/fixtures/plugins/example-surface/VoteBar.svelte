<!-- Shows the votes as they were written, without the counts that leave guests out. -->
<script lang="ts">
	import type { OverrideProps } from "@tingbok/plugin-sdk";
	import type {} from "../../../../src/plugins/builtin/motions/types.ts";

	const { Original, votes }: OverrideProps<"builtin:motions/VoteBar"> =
		$props();
</script>

<Original {votes} />
