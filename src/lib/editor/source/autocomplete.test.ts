import { CompletionContext } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import type { SyntaxContribution } from "@tingbok/plugin-sdk";
import { createSyntaxRegistry } from "#lib/syntax/registry.ts";
import {
	blockNameSource,
	idsIn,
	personSource,
	tagSource,
	wikiIdSource,
} from "./autocomplete.ts";

const todo: SyntaxContribution = {
	lang: "todo",
	aliases: ["task"],
	bare: "markdown",
	body: "markdown",
	schema: v.object({}),
	abbreviation: { mention: "assignees", form: "taskline" },
};
const note: SyntaxContribution = {
	lang: "note",
	bare: "markdown",
	body: "markdown",
	schema: v.object({}),
};

const registry = createSyntaxRegistry([
	{ pluginId: "test:todos", contribution: todo },
	{ pluginId: "test:notes", contribution: note },
]);

/** A completion context at the end of `text` (or at `position`). */
function contextFor(text: string, position = text.length, explicit = false) {
	const state = EditorState.create({ doc: text });
	return new CompletionContext(state, position, explicit);
}

describe("blockNameSource", () => {
	it("offers the block type names and aliases after a word at the start of a line", () => {
		const result = blockNameSource(registry)(contextFor("to"));
		expect(result).not.toBeNull();
		const labels = result!.options.map((option) => option.label);
		expect(labels).toEqual(["note", "task", "todo"]);
		expect(result!.from).toBe(0);
	});

	it("is quiet once the word is not the first on its line, or the line is not a word", () => {
		expect(blockNameSource(registry)(contextFor("Send to"))).toBeNull();
		expect(blockNameSource(registry)(contextFor("- to"))).toBeNull();
		expect(blockNameSource(registry)(contextFor("1x"))).toBeNull();
	});

	it("starts the completion at the start of its own line", () => {
		const result = blockNameSource(registry)(contextFor("intro\nno", 8));
		expect(result?.from).toBe(6);
	});
});

describe("idsIn", () => {
	it("reads the front matter ids of the document, once each and sorted", () => {
		const text = [
			"---",
			"id: 0190f2a0-1111",
			"---",
			"id: 0190f2a0-0002",
			'id: "0190f2a0-0002"',
			"id:",
			"  nested: value",
			"not id: here",
		].join("\n");
		expect(idsIn(text)).toEqual(["0190f2a0-0002", "0190f2a0-1111"]);
	});

	it("finds nothing in a text without ids", () => {
		expect(idsIn("# Heading\n\nText.")).toEqual([]);
	});
});

describe("wikiIdSource", () => {
	const text = "id: alpha\n\nSee [[al";

	it("offers the ids of the document after a link opens", () => {
		const result = wikiIdSource(contextFor(text));
		expect(result?.from).toBe(text.length - 2);
		expect(result?.options.map((option) => option.label)).toEqual(["alpha"]);
	});

	it("is quiet outside a link", () => {
		expect(wikiIdSource(contextFor("See al"))).toBeNull();
		expect(wikiIdSource(contextFor("[[done]] then"))).toBeNull();
	});
});

describe("blockNameSource without a block type name", () => {
	it("offers only the names that registrations have", () => {
		const bare = createSyntaxRegistry([
			{ pluginId: "test:bare", contribution: { schema: v.object({}) } },
			{ pluginId: "test:todos", contribution: todo },
		]);
		const result = blockNameSource(bare)(contextFor("to"));
		expect(result?.options.map((option) => option.label)).toEqual([
			"task",
			"todo",
		]);
	});
});

describe("personSource", () => {
	const people = [
		{ name: "chris" },
		{ name: "ben", archived: true },
		{ name: "anna" },
		{ name: "anna" },
	];

	it("offers the active handles of the directory after an @, starting at the @", () => {
		const result = personSource(people)(contextFor("Ask @an"));
		expect(result?.from).toBe(4);
		expect(result?.options.map((option) => option.label)).toEqual([
			"@anna",
			"@chris",
		]);
	});

	it("offers the handles right after an @ at the start of the text", () => {
		const result = personSource(people)(contextFor("@"));
		expect(result?.from).toBe(0);
		expect(result?.options.map((option) => option.label)).toEqual([
			"@anna",
			"@chris",
		]);
	});

	it("is quiet on an @ inside a word, such as an address, and without an @", () => {
		expect(personSource(people)(contextFor("mail ana@x"))).toBeNull();
		expect(personSource(people)(contextFor("plain text"))).toBeNull();
	});

	it("is quiet once the caret is past a name and a space", () => {
		expect(personSource(people)(contextFor("@anna ok"))).toBeNull();
	});
});

describe("tagSource", () => {
	const tags = ["beta", "alpha", "alpha"];

	it("offers the tags after a # that starts a word, starting at the #", () => {
		const result = tagSource(tags)(contextFor("Paint #al"));
		expect(result?.from).toBe(6);
		expect(result?.options.map((option) => option.label)).toEqual([
			"#alpha",
			"#beta",
		]);
	});

	it("offers every tag right after a # at the start of the text", () => {
		const result = tagSource(tags)(contextFor("#"));
		expect(result?.from).toBe(0);
		expect(result?.options).toHaveLength(2);
	});

	it("is quiet on a # inside a word, a path or a fragment, and without a #", () => {
		expect(tagSource(tags)(contextFor("see word#al"))).toBeNull();
		expect(tagSource(tags)(contextFor("docs/#al"))).toBeNull();
		expect(tagSource(tags)(contextFor("plain text"))).toBeNull();
	});
});
