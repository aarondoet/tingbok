/*
 * The packages a build holds once, however many plugins bring their own. A plugin from its own repository has
 * the SDK and its peers in its own `node_modules`, for its types and tests. Bundled as well, they would be a
 * second copy beside the app's: ProseMirror and CodeMirror compare classes, Svelte and the SDK keep state in
 * their modules. So these packages always resolve from the app (Vite's `resolve.dedupe`).
 */

/** The libraries under the SDK's editor peers, which a plugin may reach through another package. */
const UNDER_THE_EDITORS = [
	"@lezer/common",
	"@lezer/highlight",
	"@lezer/lr",
	"prosemirror-changeset",
	"prosemirror-commands",
	"prosemirror-dropcursor",
	"prosemirror-gapcursor",
	"prosemirror-history",
	"prosemirror-inputrules",
	"prosemirror-keymap",
	"prosemirror-model",
	"prosemirror-schema-list",
	"prosemirror-state",
	"prosemirror-tables",
	"prosemirror-transform",
	"prosemirror-view",
];

/** The SDK, its peers and the libraries under them, from the SDK's `package.json`. */
export function sharedPackages(sdk: {
	name: string;
	peerDependencies: Record<string, string>;
}): string[] {
	return [sdk.name, ...Object.keys(sdk.peerDependencies), ...UNDER_THE_EDITORS];
}
