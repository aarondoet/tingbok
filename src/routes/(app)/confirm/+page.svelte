<!--
	Signing in once more before a step that needs proof of who is at the computer. A plain form post, so it works
	without JavaScript.
-->
<script lang="ts">
	import { A, Alert, Button, Heading, P } from "@tingbok/plugin-sdk/ui";
	import { m } from "#lib/i18n/generated/messages.js";
	import type { PageProps } from "./$types";

	const { data }: PageProps = $props();

	const PROBLEMS = {
		"time-missing": m.confirm_time_missing,
		"not-fresh": m.confirm_not_fresh,
		"other-user": m.confirm_other_user,
		ended: m.confirm_ended,
		"rate-limited": m.confirm_rate_limited,
		failed: m.confirm_failed,
	};
</script>

<div class="flex max-w-prose flex-col gap-2">
	<Heading level={1}>{m.confirm_title()}</Heading>
	{#if data.problem !== undefined}
		<Alert kind="danger" role="alert">{PROBLEMS[data.problem]()}</Alert>
	{/if}
	<P>{m.confirm_intro()}</P>
	<P>{m.confirm_duration({ minutes: data.minutes })}</P>
	<form method="post" action="/auth/confirm">
		<input type="hidden" name="redirect" value={data.redirect} />
		<Button>{m.confirm_button()}</Button>
	</form>
	<P><A standalone href={data.redirect}>{m.confirm_back()}</A></P>
</div>
