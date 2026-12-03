<!--
	Shown once after signing in when the identity provider sent no groups: the user is signed in,
	but without groups they may see only what every signed-in user may see. Plain text and a link,
	so it works without JavaScript.
-->
<script lang="ts">
	import { A, Heading, P } from "@tingbok/plugin-sdk/ui";
	import { m } from "#lib/i18n/generated/messages.js";
	import type { PageProps } from "./$types";

	const { data }: PageProps = $props();
</script>

<div class="flex max-w-prose flex-col gap-2">
	<Heading level={1}>{m.no_groups_title()}</Heading>
	<P>{m.no_groups_explanation()}</P>
	<P>{m.no_groups_ask_admin()}</P>
	<P>
		<A
			href={data.redirect}
			class="inline-flex min-h-control items-center pointer-coarse:min-h-touch"
		>
			{m.no_groups_continue()}
		</A>
	</P>
</div>
