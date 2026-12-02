<!-- Gallery: a breadcrumb trail. -->
<script lang="ts">
	import Breadcrumb from "./Breadcrumb.svelte";
</script>

<Breadcrumb
	items={[
		{ label: "Meeting types", href: "#types" },
		{ label: "Board meeting", href: "#board" },
	]}
	current="Protocol of 24 December"
/>
