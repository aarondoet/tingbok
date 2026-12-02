<!--
	The theme toggle: light, dark or as the system. Needs JavaScript, so it stays hidden until it is
	mounted (without JavaScript the page follows the system setting through CSS). Follows changes
	made in other tabs.
-->
<script lang="ts">
	import { onMount } from "svelte";
	import { m } from "#lib/i18n/generated/messages.js";
	import {
		applyTheme,
		readTheme,
		THEME_KEY,
		type ThemeChoice,
		writeTheme,
	} from "./theme.ts";

	const id = $props.id();
	let mounted = $state(false);
	let choice = $state<ThemeChoice>("system");

	function save() {
		writeTheme(choice);
	}

	onMount(() => {
		choice = readTheme();
		mounted = true;
		const onStorage = (event: StorageEvent) => {
			if (event.key !== THEME_KEY && event.key !== null) return;
			choice = readTheme();
			applyTheme(choice);
		};
		addEventListener("storage", onStorage);
		return () => removeEventListener("storage", onStorage);
	});
</script>

<span class="inline-flex items-center gap-1 text-sm" hidden={!mounted}>
	<label for="{id}-theme">{m.theme_label()}</label>
	<select
		id="{id}-theme"
		class="min-h-control rounded border border-border bg-surface px-1 text-fg pointer-coarse:min-h-touch"
		bind:value={choice}
		onchange={save}
	>
		<option value="system">{m.theme_system()}</option>
		<option value="light">{m.theme_light()}</option>
		<option value="dark">{m.theme_dark()}</option>
	</select>
</span>
