<!-- A page that other plugins add to: each note can be replaced, and has a slot for actions. -->
<script lang="ts">
	import { Replaceable, Slot } from "@tingbok/plugin-sdk/client";
	import { Heading } from "@tingbok/plugin-sdk/ui";
	import { m } from "./i18n.gen.js";
	import Note from "./Note.svelte";

	const notes = $derived([{ noteId: "n-1", text: m.marker() }]);
</script>

<Heading level={1}>{m.title()}</Heading>
{#each notes as note (note.noteId)}
	<Replaceable key="example:surface/Note" component={Note} props={note} />
	<Slot name="example:surface/note.actions" props={{ noteId: note.noteId }} />
{/each}
