<!--
	Test-only: records an access-list change through the audit helper, so the e2e tests can see it
	in the audit viewer before the meeting type admin exists (P6-3). Works without JavaScript.
-->
<script lang="ts">
	import { Button, Form, Heading } from "@tingbok/plugin-sdk/ui";
	import { seedAccessListChange } from "./seed.remote.ts";
	import { SeedAccessList } from "./seed.schema.ts";

	// Test-only demo labels, never shown to users.
	const text = {
		heading: "Seed an access-list change",
		record: "Record the change",
	};
</script>

<Heading level={1}>{text.heading}</Heading>
<Form form={seedAccessListChange.preflight(SeedAccessList)}>
	<Button type="submit">{text.record}</Button>
</Form>
