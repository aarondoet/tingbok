<!-- A link from a page or a dialog to its section of the documentation. `subject` names it for screen readers. -->
<script lang="ts">
	import { A } from "@tingbok/plugin-sdk/ui";
	import { m } from "#lib/i18n/generated/messages.js";
	import { HELP_TOPICS, type HelpTopic } from "./help.ts";

	const { topic, subject }: { topic: HelpTopic; subject: string } = $props();
</script>

<A
	href={HELP_TOPICS[topic]}
	aria-label={m.docs_help_named({ subject })}
	class="inline-flex min-h-6 items-center text-sm pointer-coarse:min-h-touch pointer-coarse:min-w-touch"
>
	{m.docs_help()}
</A>
