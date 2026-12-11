/*
 * Test-only: the source editor's test page logic (the test registry and the room connection). The
 * code runs only in builds with test routes. Marker: tingbok-test-route.
 */
import * as Y from "@y/y";
import { Awareness } from "@y/protocols/awareness";
import * as v from "valibot";
import { m } from "#lib/i18n/generated/messages.js";
import {
	connectProtocol,
	type ProtocolSocket,
} from "#lib/editor/source/socket.ts";
import {
	createSyntaxRegistry,
	type SyntaxRegistry,
} from "#lib/syntax/registry.ts";

/** The test-only block types: a shorthand todo, and three types named like the built-in ones. */
export function testRegistry(): SyntaxRegistry {
	if (!__TEST_ROUTES__) return createSyntaxRegistry([]);
	const statuses = ["open", "resolved"] as const;
	const insert = (order: number) => ({
		label: m.visual_editor_rule as never,
		icon: "plus",
		order,
	});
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
				insert: insert(1),
			},
		},
		{
			pluginId: "test:motions",
			contribution: {
				lang: "motion",
				bare: "markdown",
				body: "markdown",
				schema: v.object({ title: v.optional(v.string()) }),
				insert: insert(2),
			},
		},
		{
			pluginId: "test:meetings",
			contribution: {
				lang: "meeting",
				bare: "markdown",
				body: "markdown",
				schema: v.object({ place: v.optional(v.string()) }),
				insert: insert(3),
			},
		},
		{
			pluginId: "test:calendar",
			contribution: {
				lang: "calendar",
				bare: "markdown",
				body: "markdown",
				schema: v.object({ start: v.optional(v.string()) }),
				insert: insert(4),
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
