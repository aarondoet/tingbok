<!--
	The control of a recipient in a generated form (`widget: "builtin:mail/recipient"`): the rules of a meeting type
	use it. Until the kinds of recipients are loaded, and when they cannot be, the recipient is a plain text.
-->
<script lang="ts">
	import type { SettingWidgetProps } from "@tingbok/plugin-sdk";
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { onMount } from "svelte";
	import { m } from "./i18n.gen.js";
	import RecipientField, {
		type RecipientChoice,
	} from "./RecipientField.svelte";

	const props: SettingWidgetProps = $props();
	const actions = usePluginActions("builtin:mail");

	let types = $state.raw<RecipientChoice[]>([]);
	onMount(async () => {
		types = await actions.recipientTypes({}).catch(() => []);
	});
</script>

<RecipientField {...props} {types} kindLabel={m.recipient_kind()} />
