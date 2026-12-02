<!-- Gallery: a modal with actions, and drawers from both sides. -->
<script lang="ts">
	import Button from "./Button.svelte";
	import Drawer from "./Drawer.svelte";
	import Modal from "./Modal.svelte";

	let modal = $state(false);
	let start = $state(false);
	let end = $state(false);
	const openModal = () => (modal = true);
	const openStart = () => (start = true);
	const openEnd = () => (end = true);
	const closeModal = () => (modal = false);
</script>

<div class="flex gap-1">
	<Button type="button" onclick={openModal}>Edit meeting</Button>
	<Button type="button" color="secondary" onclick={openStart}>Menu</Button>
	<Button type="button" color="secondary" onclick={openEnd}>Details</Button>
</div>

<Modal bind:open={modal} title="Edit meeting">
	<p>The meeting starts at 18:00.</p>
	{#snippet footer()}
		<Button type="button" color="secondary" onclick={closeModal}>
			Discard
		</Button>
		<Button type="button" onclick={closeModal}>Save</Button>
	{/snippet}
</Modal>
<Drawer bind:open={start} side="start" title="Menu"><p>Navigation</p></Drawer>
<Drawer bind:open={end} title="Details"><p>Attendance: 12</p></Drawer>
