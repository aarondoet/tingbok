<!--
	A page that other plugins add to: each note can be replaced, and has a slot for actions. It counts the messages
	that wait in the inbox, and asks again as soon as one arrives.
-->
<script lang="ts">
	import {
		Replaceable,
		Slot,
		useLive,
		usePluginActions,
	} from "@tingbok/plugin-sdk/client";
	import { Heading, P } from "@tingbok/plugin-sdk/ui";
	import { m } from "./i18n.gen.js";
	import Note from "./Note.svelte";

	const actions = usePluginActions("example:surface");
	let messages = $state(0);
	useLive("example:surface/inbox", {}, async () => {
		({ messages } = await actions.waiting({}));
	});

	const notes = $derived([{ noteId: "n-1", text: m.marker() }]);
</script>

<Heading level={1}>{m.title()}</Heading>
<P>{m.waiting({ count: messages })}</P>
{#each notes as note (note.noteId)}
	<Replaceable key="example:surface/Note" component={Note} props={note} />
	<Slot name="example:surface/note.actions" props={{ noteId: note.noteId }} />
{/each}
