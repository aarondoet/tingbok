<!-- Keeps a search result as it is: an override would draw its own kind and pass on all others like this. -->
<script lang="ts">
	import type { OverrideProps } from "@tingbok/plugin-sdk";
	import type {} from "../../../../src/plugins/builtin/search/types.ts";

	const { Original, ...props }: OverrideProps<"builtin:search/ResultRow"> =
		$props();
</script>

<Original {...props} />
