<!-- Gallery: the first page of three, and the middle of a long list. -->
<script lang="ts">
	import Pagination from "./Pagination.svelte";

	const href = (page: number) => `?page=${page}`;
</script>

<div class="flex flex-col gap-2">
	<Pagination page={1} pages={3} {href} />
	<Pagination page={10} pages={20} {href} label="Search results" />
</div>
