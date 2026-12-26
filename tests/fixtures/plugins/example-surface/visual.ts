import type { VisualEditorSetup } from "@tingbok/plugin-sdk";
import { pmState } from "@tingbok/plugin-sdk/editor";

/** Marks the visual editor's text area. */
const setup: VisualEditorSetup = () => ({
	plugins: [
		new pmState.Plugin({
			props: { attributes: { "data-surface": "visual" } },
		}),
	],
});
export default setup;
