<script lang="ts">
	import { A, Button, ConfirmDialog, Heading, P } from "@tingbok/plugin-sdk/ui";
	import { m } from "./i18n.gen.js";

	let confirming = $state(false);
</script>

<Heading level={1}>{m.title()}</Heading>
<P>{m.description()}</P>
<Button onclick={() => (confirming = true)}>{m.reset_button()}</Button>
<A href="/hello">{m.title()}</A>
{#if confirming}
	<ConfirmDialog
		title={m.reset_title()}
		confirmLabel={m.reset_button()}
		danger
		onconfirm={() => (confirming = false)}
		onabort={() => (confirming = false)}
	>
		<P>{m.description()}</P>
	</ConfirmDialog>
{/if}
