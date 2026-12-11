/*
 * Test-only: the source editor's test page logic (the test registry and the room connection). The
 * code runs only in builds with test routes. Marker: tingbok-test-route.
 */
import * as Y from "@y/y";
import { Awareness } from "@y/protocols/awareness";
import * as v from "valibot";
import {
	connectProtocol,
	type ProtocolSocket,
} from "#lib/editor/source/socket.ts";
import {
	createSyntaxRegistry,
	type SyntaxRegistry,
} from "#lib/syntax/registry.ts";

/** A test-only shorthand type: `todo Send minutes @anna`. Empty in builds without test routes. */
export function testRegistry(): SyntaxRegistry {
	if (!__TEST_ROUTES__) return createSyntaxRegistry([]);
	const statuses = ["open", "resolved"] as const;
	return createSyntaxRegistry([
		{
			pluginId: "test:todos",
			contribution: {
				lang: "todo",
				bare: "markdown",
				body: "markdown",
				schema: v.object({
					status: v.optional(v.picklist(statuses), "open"),
					assignees: v.optional(v.array(v.string())),
				}),
				abbreviation: { mention: "assignees", form: "taskline" },
			},
		},
	]);
}

/** The document, awareness and connection of a room, for the editor. */
export type TestRoom = {
	ytext: Y.Node;
	awareness: Awareness;
	close(): void;
};

/** Connects to the protocol's room at `/collab/<protocolId>` on this origin. */
export function openTestRoom(protocolId: string): TestRoom | undefined {
	if (!__TEST_ROUTES__) return undefined;
	const doc = new Y.Doc();
	const awareness = new Awareness(doc);
	const scheme = location.protocol === "https:" ? "wss:" : "ws:";
	const socket: ProtocolSocket = connectProtocol({
		doc,
		awareness,
		url: `${scheme}//${location.host}/collab/${protocolId}`,
	});
	return {
		ytext: doc.get("source"),
		awareness,
		close() {
			socket.close();
			doc.destroy();
		},
	};
}
