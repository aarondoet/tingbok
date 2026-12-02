<!-- Gallery: every kind of alert, with and without a title. -->
<script lang="ts">
	import Alert from "./Alert.svelte";
</script>

<div class="grid max-w-md gap-1">
	<Alert>The agenda is locked from Friday.</Alert>
	<Alert kind="success" title="Published">
		Everyone can read the protocol.
	</Alert>
	<Alert kind="warning">Two todos have no assignee.</Alert>
	<Alert kind="danger" title="Not saved" role="alert">
		The server is unreachable.
	</Alert>
</div>
