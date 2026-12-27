<!-- Shows every list of todos in its short form, in place of what the page asked for. -->
<script lang="ts">
	import type { OverrideProps } from "@tingbok/plugin-sdk";
	import type {} from "../../../../src/plugins/builtin/todos/types.ts";

	const { Original, ...props }: OverrideProps<"builtin:todos/TodoList"> =
		$props();
</script>

<Original {...props} compact />
