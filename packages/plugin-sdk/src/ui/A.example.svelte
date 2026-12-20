<!-- Gallery: a link inside text, and one that stands alone and opens in a new tab. -->
<script lang="ts">
	import A from "./A.svelte";
	import P from "./P.svelte";
</script>

<P>Read the <A href="#agenda">agenda</A> before the meeting.</P>
<P>
	<A
		standalone
		href="https://example.org/"
		target="_blank"
		rel="noopener noreferrer"
	>
		Example site
	</A>
</P>
