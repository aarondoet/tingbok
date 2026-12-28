import {
	pmState,
	pmView,
	type VisualEditorSetup,
} from "@tingbok/plugin-sdk/editor";
import { m } from "./i18n.gen.js";
import { requests } from "./requests.js";

/** A suggestion and where it goes. */
type Suggestion = { text: string; at: number };

/**
 * Shows the suggested text at the cursor, where it is not part of the document yet. Tab takes it, Escape drops it.
 */
const setup: VisualEditorSetup = ({
	actions,
	announce,
	isReadOnly,
	protocolId,
}) => {
	const key = new pmState.PluginKey<Suggestion | undefined>("roadmap-suggest");

	/** Asks for a suggestion and shows it, unless the editor has none to show it in any more. */
	const suggest = async (view: pmView.EditorView) => {
		view.focus();
		const { text } = await actions("roadmap:suggest").summary({ protocolId });
		if (view.isDestroyed) return;
		if (text === undefined) return announce(m.nothing());
		const suggestion: Suggestion = { text, at: view.state.selection.to };
		view.dispatch(view.state.tr.setMeta(key, suggestion));
		announce(m.suggested({ text }));
	};

	return {
		plugins: [
			new pmState.Plugin<Suggestion | undefined>({
				key,
				state: {
					init: () => undefined,
					apply: (tr, suggestion) => {
						const next = tr.getMeta(key) as Suggestion | null | undefined;
						if (next !== undefined) return next ?? undefined;
						return (
							suggestion && {
								...suggestion,
								at: tr.mapping.map(suggestion.at),
							}
						);
					},
				},
				props: {
					decorations: (state) => {
						const suggestion = key.getState(state);
						return (
							suggestion &&
							pmView.DecorationSet.create(state.doc, [
								pmView.Decoration.widget(suggestion.at, () => {
									const draft = document.createElement("ins");
									draft.className = "text-muted";
									draft.dataset["suggestion"] = "";
									draft.textContent = suggestion.text;
									return draft;
								}),
							])
						);
					},
					// Before the editor's own keys, which `handleKeyDown` would come after.
					handleDOMEvents: {
						keydown: (view, event) => {
							const suggestion = key.getState(view.state);
							if (suggestion === undefined) return false;
							const taken = event.key === "Tab" && !isReadOnly();
							if (!taken && event.key !== "Escape") return false;
							event.preventDefault();
							const tr = view.state.tr.setMeta(key, null);
							view.dispatch(
								taken ? tr.insertText(suggestion.text, suggestion.at) : tr,
							);
							return true;
						},
					},
				},
				view: (view) => {
					const ask = () => void suggest(view);
					requests.addEventListener(protocolId, ask);
					return {
						destroy: () => requests.removeEventListener(protocolId, ask),
					};
				},
			}),
		],
	};
};
export default setup;
