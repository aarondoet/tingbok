<!-- Gallery: buttons that show each kind of toast (the root layout shows them). -->
<script lang="ts">
	import Button from "./Button.svelte";
	import { toast } from "./toast.svelte.ts";

	const info = () => toast("The meeting was moved to room 2.");
	const success = () => toast("Protocol saved.", "success");
	const error = () => toast("The protocol could not be published.", "error");
</script>

<div class="flex gap-1">
	<Button type="button" color="secondary" onclick={info}>Information</Button>
	<Button type="button" color="secondary" onclick={success}>Success</Button>
	<Button type="button" color="secondary" onclick={error}>Error</Button>
</div>
