<!-- Test helper: calls a plugin action through usePluginActions and shows the answer or the failure. -->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";

	const actions = usePluginActions("builtin:people" as never) as unknown as {
		listGroups(input: unknown): Promise<unknown>;
	};
	let answer = $state("waiting");
	actions
		.listGroups({ includeArchived: true })
		.then((value) => (answer = JSON.stringify(value)))
		.catch((error: Error) => (answer = `failed: ${error.message}`));
</script>

<p data-answer>{answer}</p>
