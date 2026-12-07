<script lang="ts">
	import { Button, Heading, P, Pagination } from "@tingbok/plugin-sdk/ui";
	import { m } from "./i18n.gen.js";
</script>

<Heading level={1}>{m.title()}</Heading>
<P>{m.description()}</P>
<Pagination page={1} pages={3} href={(page) => `?page=${page}`} />
<Button>{m.greet_button()}</Button>
