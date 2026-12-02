<!-- Gallery: a table with a caption, column headers and a row header. -->
<script lang="ts">
	import Table from "./Table.svelte";
	import TableBody from "./TableBody.svelte";
	import TableCaption from "./TableCaption.svelte";
	import TableCell from "./TableCell.svelte";
	import TableHead from "./TableHead.svelte";
	import TableHeaderCell from "./TableHeaderCell.svelte";
	import TableRow from "./TableRow.svelte";
</script>

<Table>
	<TableCaption>Votes on the budget</TableCaption>
	<TableHead>
		<TableRow>
			<TableHeaderCell>Option</TableHeaderCell>
			<TableHeaderCell>Votes</TableHeaderCell>
		</TableRow>
	</TableHead>
	<TableBody>
		<TableRow>
			<TableHeaderCell scope="row">Yes</TableHeaderCell>
			<TableCell>9</TableCell>
		</TableRow>
		<TableRow>
			<TableHeaderCell scope="row">No</TableHeaderCell>
			<TableCell>2</TableCell>
		</TableRow>
	</TableBody>
</Table>
