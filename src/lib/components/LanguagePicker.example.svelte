<!-- Gallery: the language picker with two complete languages and a partial one. -->
<script lang="ts">
	import LanguagePicker from "./LanguagePicker.svelte";

	const languages = [
		{ locale: "en", label: "English 100 %" },
		{ locale: "de", label: "Deutsch (German) 100 %" },
		{ locale: "fr", label: "français (French) 40 %" },
	];
</script>

<LanguagePicker {languages} current="en" />
