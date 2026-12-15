<!--
	The name of a calendar with its scope, as text. Used wherever an event says where it is written; the scope is
	a word, so it is not carried by colour alone.
-->
<script lang="ts">
	import { Badge } from "@tingbok/plugin-sdk/ui";
	import { m } from "./i18n.gen.js";

	let { name, scope }: { name: string; scope: "user" | "shared" } = $props();
</script>

<Badge>{name} · {scope === "shared" ? m.scope_shared() : m.scope_own()}</Badge>
