import type { SourceEditorSetup } from "@tingbok/plugin-sdk";
import { cmView } from "@tingbok/plugin-sdk/editor";

/** Marks the source editor's text area. */
const setup: SourceEditorSetup = () =>
	cmView.EditorView.contentAttributes.of({ "data-surface": "source" });
export default setup;
