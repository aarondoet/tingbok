<!-- The category that applies to a motion, saying when it is the meeting type's default. -->
<script lang="ts">
	import { m } from "./i18n.gen.js";

	const {
		category,
	}: {
		category: { key: string; label?: string | undefined; isDefault: boolean };
	} = $props();

	const name = $derived(category.label ?? category.key);
</script>

<p>
	{category.isDefault
		? m.category_default({ name })
		: m.category_named({ name })}
</p>
