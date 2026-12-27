<!--
	The sign-in page: one button that starts signing in at the organisation's identity provider. A
	plain form post, so it works without JavaScript.
-->
<script lang="ts">
	import { Alert, Button, Heading, P } from "@tingbok/plugin-sdk/ui";
	import { m } from "#lib/i18n/generated/messages.js";
	import type { PageProps } from "./$types";

	const { data }: PageProps = $props();
</script>

<div class="flex max-w-prose flex-col gap-2">
	<Heading level={1}>{m.login_title()}</Heading>
	{#if data.problem === "rate-limited"}
		<Alert kind="warning" role="alert">{m.login_rate_limited()}</Alert>
	{:else if data.problem === "session-ended"}
		<Alert kind="warning" role="alert">{m.login_session_ended()}</Alert>
	{:else if data.problem === "session-expired"}
		<Alert kind="warning" role="alert">{m.login_session_expired()}</Alert>
	{:else if data.problem === "signed-out"}
		<Alert kind="warning" role="alert">{m.login_signed_out()}</Alert>
	{:else if data.problem === "refused"}
		<Alert kind="danger" role="alert">
			{m.login_refused({ reason: data.reason! })}
		</Alert>
	{:else if data.problem === "failed"}
		<Alert kind="danger" role="alert">{m.login_failed()}</Alert>
	{/if}
	<P>{m.login_intro()}</P>
	<form method="post" action="/auth/sign-in">
		<input type="hidden" name="redirect" value={data.redirect} />
		<Button>{m.login_button()}</Button>
	</form>
</div>
