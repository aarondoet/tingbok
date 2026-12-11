import * as Y from "@y/y";
import {
	Awareness,
	applyAwarenessUpdate,
	encodeAwarenessUpdate,
} from "@y/protocols/awareness";
import { describe, expect, it } from "vitest";
import { createSyntaxRegistry } from "#lib/syntax/registry.ts";
import { VisualBridge } from "../bridge/bridge.ts";
import { safeColor, remoteDecorations } from "./presence.ts";

const NAME = "source";

/** A room with its text, a bridge on it, and its awareness. */
function room(text: string) {
	const doc = new Y.Doc();
	doc.get(NAME).insert(0, text);
	const awareness = new Awareness(doc);
	const bridge = new VisualBridge(doc, NAME, {}, createSyntaxRegistry([]));
	return { doc, awareness, bridge, ytext: doc.get(NAME) as Y.Node };
}

/** Another collaborator's awareness state, applied to a room's awareness. */
function remoteState(
	target: Awareness,
	fields: Record<string, unknown>,
	clientID: number,
) {
	const remoteDoc = new Y.Doc();
	remoteDoc.clientID = clientID;
	const remote = new Awareness(remoteDoc);
	for (const [key, value] of Object.entries(fields)) {
		remote.setLocalStateField(key, value);
	}
	applyAwarenessUpdate(
		target,
		encodeAwarenessUpdate(remote, [clientID]),
		"test",
	);
}

/** The encoded relative position of an offset in a text of a document. */
function encoded(text: Y.Node, offset: number): number[] {
	return Array.from(
		Y.encodeRelativePosition(
			Y.createRelativePositionFromTypeIndex(text, offset),
		),
	);
}

describe("remoteDecorations", () => {
	it("shows a collaborator's cursor, and a selection between two distinct positions", () => {
		const { awareness, bridge, ytext } = room("Body");
		const cursor = { anchor: encoded(ytext, 1), head: encoded(ytext, 3) };
		remoteState(
			awareness,
			{ user: { name: "Grace", color: "#dc2626" }, visual: cursor },
			7,
		);
		const decorations = remoteDecorations(bridge.view, bridge, awareness);
		expect(decorations.find()).toHaveLength(2);
		expect(
			decorations.find().map((decoration) => decoration.spec.key),
		).toContain("cursor-7");
	});

	it("skips a state without a user or without a cursor", () => {
		const { awareness, bridge, ytext } = room("Body");
		remoteState(
			awareness,
			{ user: { name: "No cursor", color: "#dc2626" } },
			8,
		);
		remoteState(
			awareness,
			{ visual: { anchor: [], head: encoded(ytext, 1) } },
			9,
		);
		expect(
			remoteDecorations(bridge.view, bridge, awareness).find(),
		).toHaveLength(0);
	});

	it("skips a cursor that no longer exists in the text", () => {
		const { awareness, bridge } = room("Body");
		const foreign = new Y.Doc();
		foreign.clientID = 99;
		const text = foreign.get(NAME) as Y.Node;
		text.insert(0, "Gone");
		const gone = encoded(text, 1);
		remoteState(
			awareness,
			{
				user: { name: "Gone", color: "#dc2626" },
				visual: { anchor: gone, head: gone },
			},
			10,
		);
		expect(
			remoteDecorations(bridge.view, bridge, awareness).find(),
		).toHaveLength(0);
	});

	it("shows a cursor without a selection when the anchor is gone or equals the head", () => {
		const { awareness, bridge, ytext } = room("Body");
		const foreign = new Y.Doc();
		foreign.clientID = 98;
		const foreignText = foreign.get(NAME) as Y.Node;
		foreignText.insert(0, "x");
		const gone = encoded(foreignText, 0);
		remoteState(
			awareness,
			{
				user: { name: "Gone anchor", color: "#dc2626" },
				visual: { anchor: gone, head: encoded(ytext, 2) },
			},
			11,
		);
		remoteState(
			awareness,
			{
				user: { name: "Same", color: "#dc2626" },
				visual: { anchor: encoded(ytext, 2), head: encoded(ytext, 2) },
			},
			12,
		);
		const kinds = remoteDecorations(bridge.view, bridge, awareness)
			.find()
			.map((decoration) => decoration.spec.key);
		expect(kinds).toEqual(["cursor-11", "cursor-12"]);
	});

	it("does not tint a selection whose ends map to the same position", () => {
		const { awareness, bridge, ytext } = room("## Hi");
		remoteState(
			awareness,
			{
				user: { name: "Edge", color: "#dc2626" },
				visual: { anchor: encoded(ytext, 0), head: encoded(ytext, 1) },
			},
			13,
		);
		expect(
			remoteDecorations(bridge.view, bridge, awareness)
				.find()
				.map((decoration) => decoration.spec.key),
		).toEqual(["cursor-13"]);
	});
});

describe("safeColor", () => {
	it("keeps a hex colour and replaces anything else with the neutral one", () => {
		expect(safeColor("#dc2626")).toBe("#dc2626");
		expect(safeColor("red")).toBe("#2563eb");
		expect(safeColor(5)).toBe("#2563eb");
	});
});
