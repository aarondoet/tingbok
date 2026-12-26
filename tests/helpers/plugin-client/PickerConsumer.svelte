<!--
	Test helper: another plugin's page. It mounts the calendar plugin's `CalendarPicker` when that plugin is enabled,
	and says so when it is not, the way a consumer degrades.
-->
<script lang="ts">
	import { usePluginAccess } from "@tingbok/plugin-sdk/client";

	const access = usePluginAccess();
	const calendar = $derived(access.get("builtin:calendar"));
	let value = $state("");
</script>

{#if calendar}
	{const Picker = $derived(calendar.CalendarPicker)}
	<Picker bind:value label="Calendar for the meeting" />
{:else}
	<p>Calendars are off, so this meeting is not sent to a calendar.</p>
{/if}
