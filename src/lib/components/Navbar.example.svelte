<!--
	Gallery: the navbar in a row, as on wide screens. Its vertical form only appears inside the app
	shell's small-screen menu: a second navbar here would repeat the "Main" navigation landmark.
-->
<script lang="ts">
	import Navbar from "./Navbar.svelte";

	const items = [
		{ label: "Dashboard", href: "#dashboard" },
		{ label: "Protocols", href: "#protocols", current: true },
		{ label: "Todos", href: "#todos" },
	];
</script>

<Navbar {items} />
