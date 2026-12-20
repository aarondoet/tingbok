/*
 * The diagnostic markers of the visual editor: a small button at the end of the text line that a
 * diagnostic is anchored on. It shows the level as icon and text ("▲ Warning"), or "Ignored" for a
 * suppressed one, and opens the diagnostic's popover (the same entry the source editor's panel
 * shows). The marker's name carries the message, and no meaning rests on colour alone.
 */
import { Plugin } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { m } from "#lib/i18n/generated/messages.js";
import type { VisualBridge } from "../bridge/bridge.ts";
import type { DiagnosticItem } from "../diagnostics/items.ts";

/** The glyph of a level, next to its text. */
const GLYPH = { info: "ⓘ", warn: "▲", error: "✖", critical: "‼" } as const;

/** The text of a level. */
export function levelText(
	level: DiagnosticItem["diagnostic"]["level"],
): string {
	switch (level) {
		case "info":
			return m.lintentry_level_info();
		case "warn":
			return m.lintentry_level_warn();
		case "error":
			return m.lintentry_level_error();
		default:
			return m.lintentry_level_critical();
	}
}

/** A marker to draw. */
export interface Marker {
	/** Identifies the diagnostic across re-lints. */
	readonly key: string;
	readonly item: DiagnosticItem;
}

/** The meta key that makes the plugin draw its markers again. */
export const markersKey = "visual-diagnostics";

/** The element of a marker. */
export function markerElement(
	marker: Marker,
	open: (marker: Marker, element: HTMLElement) => void,
): HTMLElement {
	const { diagnostic } = marker.item;
	const button = document.createElement("button");
	button.type = "button";
	button.className = "diagnostic-marker";
	button.contentEditable = "false";
	button.dataset.diagnosticKey = marker.key;
	button.dataset.level = diagnostic.level;
	const ignored = diagnostic.suppression !== undefined;
	if (ignored) {
		button.dataset.ignored = "true";
	}
	// The glyph is generated content (see `.diagnostic-marker::before`), not text: the accessible name
	// starts with the level's word, so the visible text must be exactly that word (WCAG 2.5.3).
	button.dataset.glyph = ignored ? "⊘" : GLYPH[diagnostic.level];
	button.textContent = ignored
		? m.lintentry_ignored()
		: levelText(diagnostic.level);
	button.setAttribute(
		"aria-label",
		m.lintentry_marker_label({
			level: ignored ? m.lintentry_ignored() : levelText(diagnostic.level),
			// The label goes on in a new sentence, so the message's own full stop is left out.
			message: marker.item.message.replace(/\.$/, ""),
		}),
	);
	button.addEventListener("click", () => open(marker, button));
	return button;
}

/** The plugin that draws the markers of `markers()` at the end of their text blocks. */
export function diagnosticMarkers(
	bridge: VisualBridge,
	markers: () => readonly Marker[],
	open: (marker: Marker, element: HTMLElement) => void,
): Plugin {
	return new Plugin({
		props: {
			decorations: (state) => {
				const decorations = markers().map((marker) => {
					const at = Math.min(
						bridge.positionAt(marker.item.diagnostic.anchor.offsets.start),
						state.doc.content.size,
					);
					const $at = state.doc.resolve(at);
					const end = $at.parent.isTextblock ? $at.end() : at;
					return Decoration.widget(end, () => markerElement(marker, open), {
						key: `diagnostic-${marker.key}-${marker.item.diagnostic.suppression === undefined}`,
						side: 1,
						ignoreSelection: true,
						// The marker is a button of its own: without this the editor takes its Enter key.
						stopEvent: () => true,
					});
				});
				return DecorationSet.create(state.doc, decorations);
			},
		},
	});
}
