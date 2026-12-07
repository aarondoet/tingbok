<!-- The start page; it becomes the dashboard. -->
<script lang="ts">
	import { Heading } from "@tingbok/plugin-sdk/ui";
	import { m } from "#lib/i18n/generated/messages.js";
	import Slot from "#lib/plugin-runtime/client/Slot.svelte";
</script>

<Heading level={1}>{m.home_title()}</Heading>
<Slot name="dashboard.widget" />
