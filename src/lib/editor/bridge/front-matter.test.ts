/*
 * The protocol's own front matter in the visual model (ADR 0052): it projects to a form node when
 * it reads, its text is written back canonically, and a form edit goes through the structured-edit
 * path into the text, where the view is re-projected from it.
 */
import * as Y from "@y/y";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { createSyntaxRegistry } from "#lib/syntax/registry.ts";
import { VisualBridge } from "./bridge.ts";
import type { Node as ProseNode } from "@tiptap/pm/model";
import { blockText, blocksText, projectDocument } from "./projection.ts";
import {
	CORE_REGISTRY,
	PROTOCOL_FRONT_MATTER,
	visualSchemaFor,
} from "./schema.ts";

const NAME = "protocol";

type Registry = ReturnType<typeof createSyntaxRegistry>;

/** A client with its own document holding `text`. */
function client(text: string, registry?: Registry) {
	const doc = new Y.Doc();
	doc.clientID = 1;
	const origin = { clientID: 1 };
	doc.transact(() => {
		doc.get(NAME).insert(0, text);
	}, "initial");
	const bridge = new VisualBridge(doc, NAME, origin, registry);
	return { doc, bridge };
}

/** The visual view must equal the projection of the text, with the bridge's registry. */
function expectInSync(bridge: VisualBridge, registry?: Registry) {
	expect(bridge.view.toJSON()).toEqual(
		projectDocument(bridge.source, registry).toJSON(),
	);
}

const PROTOCOL =
	"---\n# the meeting\ntitle: Annual # short\n---\n\n# Welcome\n";

describe("the protocol's front matter in the visual model", () => {
	it("projects readable front matter to a form node that holds its YAML", () => {
		const first = projectDocument(PROTOCOL).firstChild;
		expect(first?.type.name).toBe("protocolFrontMatter");
		expect(first?.attrs.frontMatter).toBe(
			"# the meeting\ntitle: Annual # short",
		);
		expect(projectDocument(PROTOCOL).child(1).type.name).toBe("heading");
	});

	it("keeps front matter that does not read as raw text", () => {
		const broken = "---\n- one\n- two\n---\n\n# Welcome\n";
		expect(projectDocument(broken).firstChild?.type.name).toBe("rawBlock");
	});

	it("writes the form node back as its delimited YAML", () => {
		const first = projectDocument(PROTOCOL).firstChild;
		expect(first).toBeDefined();
		expect(blockText(first as NonNullable<typeof first>)).toBe(
			"---\n# the meeting\ntitle: Annual # short\n---",
		);
	});

	it("writes an empty or a finished front matter back with its delimiters", () => {
		const { schema } = visualSchemaFor(CORE_REGISTRY);
		const type = schema.nodes[PROTOCOL_FRONT_MATTER];
		expect(blockText(type?.create({ frontMatter: "" }) as ProseNode)).toBe(
			"---\n---",
		);
		expect(
			blockText(type?.create({ frontMatter: "a: 1\n" }) as ProseNode),
		).toBe("---\na: 1\n---");
	});

	it("round-trips a canonical protocol through the blocks", () => {
		const doc = projectDocument(PROTOCOL);
		expect(blocksText(doc, 0, doc.childCount)).toBe(
			"---\n# the meeting\ntitle: Annual # short\n---\n\n# Welcome",
		);
	});

	it("writes an edit of its front matter into the text and re-projects the view", () => {
		const { bridge } = client(PROTOCOL);
		bridge.editFrontMatter(
			0,
			"# the meeting\ntitle: Annual # short",
			"title",
			"Budget",
		);
		expect(bridge.source).toBe(
			"---\n# the meeting\ntitle: Budget # short\n---\n\n# Welcome\n",
		);
		expect(bridge.view.firstChild?.attrs.frontMatter).toBe(
			"# the meeting\ntitle: Budget # short",
		);
		expectInSync(bridge);
	});

	it("writes nothing when the text changed since the form read it", () => {
		const { bridge } = client(PROTOCOL);
		bridge.editFrontMatter(0, "title: Old", "title", "Budget");
		expect(bridge.source).toBe(PROTOCOL);
		expectInSync(bridge);
	});

	it("writes an edit of a block's front matter through the same path", () => {
		const registry = createSyntaxRegistry([
			{
				pluginId: "test:notes",
				contribution: {
					lang: "note",
					bare: "yaml",
					body: "markdown",
					schema: v.object({ owner: v.optional(v.string()) }),
				},
			},
		]);
		const block = "```note\n---\nowner: ada\n---\nBody\n```\n";
		const { bridge } = client(block, registry);
		bridge.editFrontMatter(0, "owner: ada\n", "owner", "grace");
		expect(bridge.source).toBe("```note\n---\nowner: grace\n---\nBody\n```\n");
		expectInSync(bridge, registry);
	});
});
