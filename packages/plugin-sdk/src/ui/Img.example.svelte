<!-- Gallery: an image with a description, and a decorative one. -->
<script lang="ts">
	import Img from "./Img.svelte";

	const square =
		"data:image/svg+xml," +
		encodeURIComponent(
			'<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#1c64f2"/></svg>',
		);
</script>

<Img src={square} alt="A blue square" width="64" height="64" />
<Img src={square} alt="" width="16" height="16" />
