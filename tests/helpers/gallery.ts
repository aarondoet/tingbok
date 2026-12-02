import { readdirSync } from "node:fs";

/** The names of the gallery examples in `dir`, as the gallery (`/dev/components`) lists them. */
const examples = (dir: string) =>
	readdirSync(dir)
		.filter((file) => file.endsWith(".example.svelte"))
		.map((file) => file.slice(0, -".example.svelte".length));

/** Every gallery example: the SDK's core components and the host's shell components. */
export const GALLERY_EXAMPLES = [
	...examples("packages/plugin-sdk/src/ui"),
	...examples("src/lib/components"),
].toSorted();
