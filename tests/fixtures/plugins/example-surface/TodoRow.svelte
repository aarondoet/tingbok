<!-- Keeps a todo of a list as it is: the smallest override of another plugin's component. -->
<script lang="ts">
	import type { OverrideProps } from "@tingbok/plugin-sdk";
	import type {} from "../../../../src/plugins/builtin/todos/types.ts";

	const { Original, ...props }: OverrideProps<"builtin:todos/TodoRow"> =
		$props();
</script>

<Original {...props} />
