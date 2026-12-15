<!--
	The notice that the agenda is locked (SPEC §6.6): since when, and whether this user may still change
	its headings and their order, because they may override the lock. The state is shown in words, not
	only by the colour of the box.
-->
<script lang="ts">
	import { Alert } from "@tingbok/plugin-sdk/ui";
	import { m } from "#lib/i18n/generated/messages.js";
	import type { Temporal } from "#lib/time/temporal.ts";

	type Props = {
		/** When the agenda was locked. */
		lockedAt: Temporal.Instant;
		/** The user may still change the agenda's headings and their order (the override). */
		override: boolean;
	};
	const { lockedAt, override }: Props = $props();
</script>

<Alert kind="info">
	<p>
		{override
			? m.agenda_lock_banner_override({ at: lockedAt })
			: m.agenda_lock_banner({ at: lockedAt })}
	</p>
</Alert>
