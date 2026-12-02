<!-- Gallery: a spinner and skeleton lines in a loading list. -->
<script lang="ts">
	import Skeleton from "./Skeleton.svelte";
	import Spinner from "./Spinner.svelte";
</script>

<div class="grid max-w-sm gap-1" aria-busy="true">
	<Spinner label="Loading protocols…" />
	<Skeleton />
	<Skeleton class="w-2/3" />
	<Skeleton class="h-16" />
</div>
