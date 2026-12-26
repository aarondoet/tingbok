import * as Y from "@y/y";
import { Awareness } from "@y/protocols/awareness";
import * as v from "valibot";
import { describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import type { SyntaxContribution } from "@tingbok/plugin-sdk";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import type { LintOptions } from "#lib/syntax/lint.ts";
import { createSyntaxRegistry } from "#lib/syntax/registry.ts";
import { VisualBridge } from "../bridge/bridge.ts";
import { createSessionUndo } from "../undo.ts";
import { createSourceEditor } from "./editor.ts";

useLocale("en");

const todo: SyntaxContribution = {
	lang: "todo",
	bare: "markdown",
	body: "markdown",
	schema: v.object({
		status: v.optional(v.picklist(["open", "resolved"]), "open"),
	}),
	abbreviation: { mention: "assignees", form: "taskline" },
};

const registry = createSyntaxRegistry([
	{ pluginId: "test:todos", contribution: todo },
]);

const lint: LintOptions = {
	registry,
	context: {
		locale: "en",
		timeZone: "UTC",
		directory: [],
		attendees: [],
		earlierOccurrences: [],
		attachments: [],
	},
};

/** Creates the editor on a fresh protocol text in a container of its own. */
function mount(extra: Partial<Parameters<typeof createSourceEditor>[0]> = {}) {
	const parent = document.createElement("div");
	document.body.append(parent);
	const doc = new Y.Doc();
	const ytext = doc.get("source");
	const awareness = new Awareness(doc);
	const announcements: string[] = [];
	const problems: number[] = [];
	const editor = createSourceEditor({
		parent,
		ytext,
		awareness,
		registry,
		lint,
		label: "Test source",
		user: { name: "Anna", color: "#2563eb" },
		announce: (message) => announcements.push(message),
		onProblems: (count) => problems.push(count),
		...extra,
	});
	const content = parent.querySelector<HTMLElement>(".cm-content")!;
	return { ytext, editor, parent, content, announcements, problems };
}

describe("createSourceEditor", () => {
	it("keeps the undo manager and the completion sources the caller gives", async () => {
		const doc = new Y.Doc();
		const ytext = doc.get("source");
		const undoManager = new Y.UndoManager(ytext);
		const stop = vi.spyOn(undoManager, "stopCapturing");
		const parent = document.createElement("div");
		document.body.append(parent);
		const editor = createSourceEditor({
			parent,
			ytext,
			awareness: new Awareness(doc),
			registry,
			lint,
			label: "Test source",
			user: { name: "Anna", color: "#2563eb" },
			announce: () => undefined,
			undoManager,
			completionSources: [() => null],
		});
		const content = parent.querySelector<HTMLElement>(".cm-content")!;
		await userEvent.click(content);
		await userEvent.keyboard("todo Ship it");
		await userEvent.keyboard("{Tab}");
		expect(stop).toHaveBeenCalledTimes(2);
		editor.destroy();
		parent.remove();
	});

	it("does not expand a selection, nor a line with the caret before its end", async () => {
		const { ytext, parent, content, editor } = mount();
		await userEvent.click(content);
		await userEvent.keyboard("todo Send minutes");
		await userEvent.keyboard("{Control>}a{/Control}");
		await userEvent.keyboard("{Tab}");
		expect(ytext.toString()).toBe("todo Send minutes");
		await userEvent.keyboard("{ArrowLeft}{ArrowLeft}");
		await userEvent.keyboard("{Tab}");
		expect(ytext.toString()).toBe("todo Send minutes");
		editor.destroy();
		parent.remove();
	});

	it("expands with the warnings of the expansion announced", async () => {
		const { ytext, parent, content, editor, announcements } = mount();
		await userEvent.click(content);
		await userEvent.keyboard("todo x color:red");
		await userEvent.keyboard("{Tab}");
		expect(ytext.toString()).toContain("x");
		expect(announcements.at(-1)).toContain("color");
		editor.destroy();
		parent.remove();
	});

	it("marks and unmarks authorship, opens the problems and destroys itself", async () => {
		const { ytext, parent, editor } = mount();
		ytext.insert(0, "Hi there");
		editor.showAuthorship([{ text: "Hi", author: "Anna", at: null }]);
		expect(parent.querySelectorAll(".cm-content .cm-author")).toHaveLength(1);
		editor.hideAuthorship();
		expect(parent.querySelectorAll(".cm-content .cm-author")).toHaveLength(0);
		editor.openProblems();
		expect(parent.querySelector(".cm-panel-lint")).not.toBeNull();
		editor.destroy();
		expect(parent.querySelector(".cm-editor")).toBeNull();
		parent.remove();
	});
	it("moves the cursor to an offset, within the text, and focuses it", async () => {
		const { ytext, editor, parent } = mount();
		ytext.insert(0, "First line\nSecond line\n");
		editor.goTo(13);
		expect(editor.view.state.selection.main.head).toBe(13);
		expect(parent.querySelector(".cm-content")).toBe(document.activeElement);
		editor.goTo(10_000);
		expect(editor.view.state.selection.main.head).toBe(
			editor.view.state.doc.length,
		);
		editor.destroy();
		parent.remove();
	});

	it("undoes a visual edit from the source editor, and drops its origin on destroy", async () => {
		const doc = new Y.Doc();
		const ytext = doc.get("source");
		ytext.insert(0, "Body");
		const origin = {};
		// One session: the visual bridge and this editor share the manager, so Mod-Z undoes either.
		const session = createSessionUndo(ytext, origin, 0);
		const bridge = new VisualBridge(doc, "source", origin, undefined, session);
		bridge.applyVisual({ kind: "insert", block: 0, offset: 4, text: "!" });
		expect(ytext.toString()).toBe("Body!");
		const parent = document.createElement("div");
		document.body.append(parent);
		const remove = vi.spyOn(session, "removeTrackedOrigin");
		const editor = createSourceEditor({
			parent,
			ytext,
			awareness: new Awareness(doc),
			registry,
			lint,
			label: "Test source",
			user: { name: "Anna", color: "#2563eb" },
			announce: () => undefined,
			undoManager: session,
		});
		const content = parent.querySelector<HTMLElement>(".cm-content")!;
		await userEvent.click(content);
		await userEvent.keyboard("{Control>}z{/Control}");
		expect(ytext.toString()).toBe("Body");
		editor.destroy();
		expect(remove).toHaveBeenCalledTimes(1);
		parent.remove();
	});
});

describe("insertBlock", () => {
	const inserted = (text: string, cursor: number, readOnly = false) => {
		const { editor, ytext } = mount();
		ytext.insert(0, text);
		editor.goTo(cursor);
		editor.setReadOnly(readOnly);
		editor.insertBlock("New");
		return ytext.toString();
	};

	it("puts the text after the block the cursor is in, as a block of its own", () => {
		expect(inserted("One\n\nTwo\n", 1)).toBe("One\n\nNew\n\nTwo\n");
	});

	it("appends after the last block, and starts an empty text", () => {
		expect(inserted("One\n\nTwo\n", 6)).toBe("One\n\nTwo\n\nNew\n");
		expect(inserted("", 0)).toBe("New");
	});

	it("leaves the cursor behind the new text", async () => {
		const { editor, ytext, content } = mount();
		ytext.insert(0, "One\n\nTwo\n");
		editor.goTo(0);
		editor.insertBlock("New");
		expect(content.contains(document.activeElement)).toBe(true);
		await userEvent.keyboard("!");
		expect(ytext.toString()).toBe("One\n\nNew!\n\nTwo\n");
	});

	it("changes nothing while the text is read-only", () => {
		expect(inserted("One\n", 0, true)).toBe("One\n");
	});
});
