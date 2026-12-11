/*
 * The collaborators' cursors and selections in the visual editor. Each client publishes its
 * selection in its awareness state as Yjs relative positions in the text, so that every view shows it
 * at the matching place. A remote cursor has a label with the collaborator's name, and a remote
 * selection a tint with the colour of its author: the name is always shown, so the colour is never
 * the only cue.
 */
import type { Awareness } from "@y/protocols/awareness";
import type { Node as ProseNode } from "@tiptap/pm/model";
import { Plugin } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { VisualBridge } from "../bridge/bridge.ts";

/** The awareness fields the editor reads and writes. */
export interface PresenceUser {
	readonly name: string;
	readonly color: string;
}

/** A selection as the awareness state carries it: the encoded relative positions of its ends. */
export interface PresenceCursor {
	readonly anchor: readonly number[];
	readonly head: readonly number[];
}

/** A colour the editor accepts for a collaborator: a hex colour, otherwise a neutral one. */
export function safeColor(color: unknown): string {
	return typeof color === "string" && /^#[0-9a-fA-F]{6}$/.test(color)
		? color
		: "#2563eb";
}

/** The decorations of the collaborators' cursors and selections in a document. */
export function remoteDecorations(
	doc: ProseNode,
	bridge: VisualBridge,
	awareness: Awareness,
): DecorationSet {
	const decorations: Decoration[] = [];
	for (const [clientId, state] of awareness.getStates()) {
		if (clientId === awareness.clientID) {
			continue;
		}
		const user = state.user as PresenceUser | undefined;
		const cursor = state.visual as PresenceCursor | undefined;
		if (user === undefined || cursor === undefined) {
			continue;
		}
		const head = bridge.decodeCursor(cursor.head);
		if (head === undefined) {
			continue;
		}
		const color = safeColor(user.color);
		const name = String(user.name);
		const headPosition = bridge.positionAt(head);
		decorations.push(
			Decoration.widget(
				headPosition,
				() => {
					const label = document.createElement("span");
					label.className = "visual-cursor";
					label.style.setProperty("--cursor-color", color);
					label.setAttribute("aria-hidden", "true");
					label.textContent = name;
					return label;
				},
				{ key: `cursor-${clientId}`, side: 0 },
			),
		);
		const anchor = bridge.decodeCursor(cursor.anchor);
		if (anchor !== undefined && anchor !== head) {
			const from = bridge.positionAt(Math.min(anchor, head));
			const to = bridge.positionAt(Math.max(anchor, head));
			if (from < to) {
				decorations.push(
					Decoration.inline(from, to, {
						class: "visual-remote-selection",
						style: `--cursor-color: ${color}`,
					}),
				);
			}
		}
	}
	return DecorationSet.create(doc, decorations);
}

/** The presence plugin: it draws `remoteDecorations` for the current document. */
export function presencePlugin(
	bridge: VisualBridge,
	awareness: Awareness,
): Plugin {
	return new Plugin({
		props: {
			decorations: (state) => remoteDecorations(state.doc, bridge, awareness),
		},
	});
}
