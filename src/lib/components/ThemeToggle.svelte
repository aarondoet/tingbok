<!--
	The theme toggle: one icon button that cycles through system, light and dark. Its name says the
	current choice. Needs JavaScript, so it stays hidden until it is mounted (without JavaScript the
	page follows the system setting through CSS). Follows changes made in other tabs.
-->
<script lang="ts">
	import { onMount } from "svelte";
	import { IconButton } from "@tingbok/plugin-sdk/ui";
	import { m } from "#lib/i18n/generated/messages.js";
	import {
		applyTheme,
		readTheme,
		THEME_KEY,
		type ThemeChoice,
		writeTheme,
	} from "./theme.ts";

	let mounted = $state(false);
	let choice = $state<ThemeChoice>("system");

	const next: Record<ThemeChoice, ThemeChoice> = {
		system: "light",
		light: "dark",
		dark: "system",
	};
	/** Path data of each choice's icon (16 × 16): a monitor, a sun, a crescent moon. */
	const icons: Record<ThemeChoice, string> = {
		system: "M1 2h14v9.5H9V13h2.5v1.5h-7V13H7v-1.5H1V2Zm1.5 1.5V10h11V3.5h-11Z",
		light:
			"M8 5a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM7.25.5h1.5V3h-1.5V.5Zm0 12.5h1.5v2.5h-1.5V13ZM.5 7.25H3v1.5H.5v-1.5Zm12.5 0h2.5v1.5H13v-1.5ZM2.6 3.66l1.06-1.06 1.77 1.77-1.06 1.06L2.6 3.66Zm9.74-1.06 1.06 1.06-1.77 1.77-1.06-1.06 1.77-1.77ZM3.66 13.4 2.6 12.34l1.77-1.77 1.06 1.06-1.77 1.77Zm9.74-1.06-1.06 1.06-1.77-1.77 1.06-1.06 1.77 1.77Z",
		dark: "M6.2 1.3a6.75 6.75 0 1 0 8.5 8.5A5.5 5.5 0 0 1 6.2 1.3Z",
	};
	const label = $derived(
		choice === "light"
			? m.theme_light()
			: choice === "dark"
				? m.theme_dark()
				: m.theme_system(),
	);

	function cycle() {
		choice = next[choice];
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

<IconButton
	{label}
	title={label}
	hidden={!mounted}
	data-theme-choice={choice}
	onclick={cycle}
>
	{#snippet icon()}
		<svg viewBox="0 0 16 16" class="fill-current">
			<path d={icons[choice]} />
		</svg>
	{/snippet}
</IconButton>
