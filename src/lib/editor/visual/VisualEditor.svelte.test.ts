import * as Y from "@y/y";
import {
	Awareness,
	applyAwarenessUpdate,
	encodeAwarenessUpdate,
} from "@y/protocols/awareness";
import * as v from "valibot";
import { EditorView } from "@tiptap/pm/view";
import { describe, expect, it, vi } from "vitest";
import type { UiExtensions, VisualEditorContext } from "@tingbok/plugin-sdk";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import {
	expectNoAxeViolations,
	expectNoAxeViolationsInBothThemes,
} from "../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import EditorTools from "../../../../tests/helpers/plugin-client/EditorTools.svelte";
import Marker from "../../../../tests/helpers/plugin-client/Text.svelte";
import Provide from "../../../../tests/helpers/plugin-client/Provide.svelte";
import FieldProbe from "../../../../tests/helpers/plugin-client/FieldProbe.svelte";
import {
	callOf,
	runtimeWithEditor,
	runtimeWithSlots,
} from "../../../../tests/helpers/plugin-client/slots.ts";
import { pmState, pmView } from "@tingbok/plugin-sdk/editor";
import { icons } from "@tingbok/plugin-sdk/ui";
import { m } from "#lib/i18n/generated/messages.js";
import { createSyntaxRegistry } from "#lib/syntax/registry.ts";
import VisualEditor from "./VisualEditor.svelte";

useLocale("en");

const registry = createSyntaxRegistry([
	{
		pluginId: "test:todos",
		contribution: {
			lang: "todo",
			bare: "markdown",
			body: "markdown",
			schema: v.object({
				status: v.optional(v.picklist(["open", "done"]), "open"),
			}),
			abbreviation: { mention: "assignees", form: "taskline" },
		},
	},
	{
		pluginId: "test:motions",
		contribution: {
			lang: "motion",
			bare: "markdown",
			body: "markdown",
			schema: v.object({}),
			insert: { label: m.visual_editor_rule as never, icon: "plus", order: 1 },
		},
	},
]);

/** A protocol's text and awareness, as the room gives them. */
function room(text: string) {
	const doc = new Y.Doc();
	const ytext = doc.get("source");
	ytext.insert(0, text);
	const awareness = new Awareness(doc);
	return { doc, ytext, awareness };
}

const user = { name: "Ada", color: "#2563eb" };

/** Renders the editor on a room. */
async function mount(
	text: string,
	extra: {
		goTo?: { offset: number };
		attachments?: {
			name: string;
			access: "public" | "internal";
			mime: string;
		}[];
		tags?: string[];
		readOnly?: boolean;
	} = {},
) {
	const connected = room(text);
	const screen = await render(VisualEditor, {
		ytext: connected.ytext,
		awareness: connected.awareness,
		registry,
		user,
		locale: "en",
		timeZone: "UTC",
		...extra,
	});
	return { ...connected, container: screen.container as HTMLElement };
}

/** The editor's content element, the one that takes the keyboard. */
function contentOf(container: HTMLElement): HTMLElement {
	const content = container.querySelector<HTMLElement>(".ProseMirror");
	if (content === null) throw new Error("no editor content");
	return content;
}

/** The toolbar button with this text. */
function toolButton(container: HTMLElement, text: string): HTMLButtonElement {
	const found = Array.from(
		container.querySelectorAll<HTMLButtonElement>(".visual-tool"),
	).find((button) => button.textContent?.trim().startsWith(text));
	if (found === undefined) throw new Error(`no tool ${text}`);
	return found;
}

/** Waits for the view to take the latest state (its updates are synchronous, the DOM is not). */
async function settle(): Promise<void> {
	await new Promise((resolve) => setTimeout(resolve, 30));
}

describe("VisualEditor", () => {
	it("renders the text and passes axe in the default state", async () => {
		const { container } = await mount("## Budget\n\nBody text");
		await settle();
		expect(contentOf(container).textContent).toContain("Budget");
		await expectNoAxeViolations(container);
	});

	it("takes a typed character into the source text", async () => {
		const { container, ytext } = await mount("Body");
		await settle();
		contentOf(container).focus();
		await userEvent.keyboard("x");
		await settle();
		expect(ytext.toString()).toBe("xBody");
	});

	it("gives the toolbar one tab stop and moves between its buttons with the arrow keys", async () => {
		const { container } = await mount("Body");
		await settle();
		const tools = Array.from(
			container.querySelectorAll<HTMLButtonElement>(".visual-tool"),
		);
		expect(tools.filter((tool) => tool.tabIndex === 0)).toHaveLength(1);
		tools[0]?.focus();
		await userEvent.keyboard("{ArrowRight}");
		expect(document.activeElement).toBe(tools[1]);
		await userEvent.keyboard("{End}");
		expect(document.activeElement).toBe(tools[tools.length - 1]);
		await userEvent.keyboard("{Home}");
		expect(document.activeElement).toBe(tools[0]);
	});

	it("marks the current block as internal from the toolbar and removes the mark again", async () => {
		const { container, ytext } = await mount("## Budget\n\nBody");
		await settle();
		contentOf(container).focus();
		const tool = toolButton(container, "Internal");
		tool.click();
		await settle();
		expect(ytext.toString()).toBe("## Budget {internal}\n\nBody");
		expect(toolButton(container, "Internal").getAttribute("aria-pressed")).toBe(
			"true",
		);
		toolButton(container, "Internal").click();
		await settle();
		expect(ytext.toString()).toBe("## Budget\n\nBody");
	});

	it("marks a single list item as internal with a chip, and removes the mark again", async () => {
		const { container, ytext } = await mount("- Budget\n- Call Max\n\nBody");
		await settle();
		contentOf(container).focus();
		toolButton(container, "Internal").click();
		await settle();
		expect(ytext.toString()).toBe("- Budget {internal}\n- Call Max\n\nBody");
		expect(toolButton(container, "Internal").getAttribute("aria-pressed")).toBe(
			"true",
		);
		expect(container.querySelector(".visual-internal-item")).not.toBeNull();
		expect(
			container.querySelector(
				".visual-raw .visual-chip-internal:not([hidden])",
			),
		).not.toBeNull();
		await expectNoAxeViolations(container);
		toolButton(container, "Internal").click();
		await settle();
		expect(ytext.toString()).toBe("- Budget\n- Call Max\n\nBody");
		expect(container.querySelector(".visual-internal-item")).toBeNull();
	});

	it("explains that a list item inside a marked item cannot be changed on its own", async () => {
		const { container, ytext } = await mount(
			"- Outer {internal}\n  - Inner\n\nBody",
		);
		await settle();
		// The caret goes into the child's line through the DOM selection, which the editor reads.
		const walker = document.createTreeWalker(
			container.querySelector(".visual-raw > pre") as Element,
			NodeFilter.SHOW_TEXT,
		);
		let text: Text | null = walker.nextNode() as Text | null;
		while (text !== null && !text.data.includes("Inner")) {
			text = walker.nextNode() as Text | null;
		}
		contentOf(container).focus();
		const selection = window.getSelection();
		selection?.setPosition(text, (text?.data.indexOf("Inner") ?? 0) + 1);
		await settle();
		const tool = toolButton(container, "Internal");
		expect(tool.getAttribute("aria-disabled")).toBe("true");
		expect(
			container.querySelector(".visual-editor-reason")?.textContent,
		).toContain("item above it");
		tool.click();
		await settle();
		expect(ytext.toString()).toBe("- Outer {internal}\n  - Inner\n\nBody");
	});

	it("explains that an inherited internal part cannot be changed from its block", async () => {
		const { container } = await mount("## Budget {internal}\n\nBody");
		await settle();
		const paragraph =
			contentOf(container).querySelectorAll<HTMLElement>(
				".visual-paragraph",
			)[0];
		if (paragraph === undefined) throw new Error("no paragraph");
		await userEvent.click(paragraph);
		await settle();
		const tool = toolButton(container, "Internal");
		expect(tool.getAttribute("aria-disabled")).toBe("true");
		expect(
			container.querySelector(".visual-editor-reason")?.textContent,
		).toContain("internal because");
	});

	it("moves an agenda item down with its move button", async () => {
		const { container, ytext } = await mount("## One\n\nA\n\n## Two\n\nB\n");
		await settle();
		const down = container.querySelector<HTMLButtonElement>(
			'button[aria-label="Move agenda item down: One"]',
		);
		down?.click();
		await settle();
		expect(ytext.toString()).toBe("## Two\n\nB\n\n## One\n\nA\n");
	});

	it("names the item in its move buttons, and leaves the drag handle to the mouse", async () => {
		const { container, ytext } = await mount("## One\n\nA\n\n## Two\n\nB\n");
		await settle();
		const names = () =>
			Array.from(container.querySelectorAll(".visual-move"), (button) =>
				button.getAttribute("aria-label"),
			);
		expect(names()).toEqual([
			"Move agenda item up: One",
			"Move agenda item down: One",
			"Move agenda item up: Two",
			"Move agenda item down: Two",
		]);
		ytext.insert(3, "Item ");
		await settle();
		expect(names()[0]).toBe("Move agenda item up: Item One");
		const handle = container.querySelector<HTMLButtonElement>(".visual-drag")!;
		expect(handle.tabIndex).toBe(-1);
		expect(handle.getAttribute("aria-hidden")).toBe("true");
	});

	it("keeps the contrast of an internal part, its chip and a pressed button in both themes", async () => {
		const { container } = await mount(
			"## Budget {internal}\n\nBody\n\n## Open\n\nText",
		);
		await settle();
		contentOf(container).focus();
		await settle();
		expect(container.querySelector(".visual-chip-internal")).not.toBeNull();
		expect(toolButton(container, "Internal").ariaPressed).toBe("true");
		await expectNoAxeViolationsInBothThemes(container);
	});

	it("draws the icon a plugin gives its insert entry, and none for core's own", async () => {
		const { container } = await mount("Body");
		await settle();
		toolButton(container, "Insert").click();
		await settle();
		const pathsOf = (group: string) =>
			[
				...container.querySelectorAll(
					`[role="group"][aria-label="${group}"] path`,
				),
			].map((path) => path.getAttribute("d"));
		expect(pathsOf("test:motions")).toEqual([icons.plus]);
		expect(pathsOf("core")).toEqual([]);
	});

	it("disables a plugin's insert inside an internal part, with the reason, and allows it outside", async () => {
		const { container } = await mount(
			"## Budget {internal}\n\nBody\n\n## Open\n\nText",
		);
		await settle();
		const paragraph =
			contentOf(container).querySelectorAll<HTMLElement>(
				".visual-paragraph",
			)[0];
		if (paragraph === undefined) throw new Error("no paragraph");
		await userEvent.click(paragraph);
		await settle();
		toolButton(container, "Insert").click();
		await settle();
		const motion = () =>
			container.querySelector<HTMLButtonElement>(
				'[role="group"][aria-label="test:motions"] [role="menuitem"]',
			);
		expect(motion()?.getAttribute("aria-disabled")).toBe("true");
		const reason = motion()?.getAttribute("aria-describedby");
		expect(reason).not.toBeNull();
		expect(
			container.querySelector(`#${CSS.escape(reason ?? "")}`)?.textContent,
		).toContain("Not allowed inside an internal part");
		await expectNoAxeViolations(container);
		// Outside an internal part the same entry is allowed.
		await userEvent.keyboard("{Escape}");
		await settle();
		const open =
			container.querySelectorAll<HTMLElement>(".visual-paragraph")[1];
		if (open === undefined) throw new Error("no paragraph");
		await userEvent.click(open);
		await settle();
		toolButton(container, "Insert").click();
		await settle();
		expect(motion()?.hasAttribute("aria-disabled")).toBe(false);
	});

	it("moves the cursor to a requested offset and focuses the text", async () => {
		const { container } = await mount("## Budget\n\nBody text", {
			goTo: { offset: 11 },
		});
		await settle();
		expect(contentOf(container)).toBe(document.activeElement);
	});

	it("expands a shorthand line with Tab", async () => {
		const { container, ytext } = await mount("todo Send minutes");
		await settle();
		contentOf(container).focus();
		await userEvent.keyboard("{End}");
		await userEvent.keyboard("{Tab}");
		await settle();
		expect(ytext.toString()).not.toBe("todo Send minutes");
		expect(ytext.toString()).toContain("Send minutes");
	});

	it("opens the block palette with a slash on an empty line", async () => {
		const { container } = await mount("");
		await settle();
		contentOf(container).focus();
		await userEvent.keyboard("/");
		await settle();
		expect(
			container.querySelector('[role="menu"][aria-label="Insert a block"]'),
		).not.toBeNull();
	});

	it("shows a collaborator's cursor with their name", async () => {
		const { container, ytext, awareness } = await mount("Body");
		await settle();
		const remote = new Awareness(new Y.Doc());
		const cursor = Array.from(
			Y.encodeRelativePosition(Y.createRelativePositionFromTypeIndex(ytext, 2)),
		);
		remote.setLocalStateField("user", { name: "Grace", color: "#dc2626" });
		remote.setLocalStateField("visual", { anchor: cursor, head: cursor });
		applyAwarenessUpdate(
			awareness,
			encodeAwarenessUpdate(remote, [remote.clientID]),
			"test",
		);
		await settle();
		expect(container.querySelector(".visual-cursor")?.textContent).toBe(
			"Grace",
		);
	});
});

describe("VisualEditor tools, menus and agenda", () => {
	/** Focuses the editor and moves the caret to the start of its first line. */
	async function focusAtStart(container: HTMLElement): Promise<void> {
		contentOf(container).focus();
		await userEvent.keyboard("{Home}");
		await settle();
	}

	/** The Insert menu's entries of one group, by their label. */
	function menuItem(container: HTMLElement, group: string, label: string) {
		const found = Array.from(
			container.querySelectorAll<HTMLButtonElement>(
				`[role="group"][aria-label="${group}"] [role="menuitem"]`,
			),
		).find((item) => item.textContent?.trim() === label);
		if (found === undefined) throw new Error(`no menu item ${label}`);
		return found;
	}

	it("sets the level of the current block with the heading tools", async () => {
		const { container, ytext } = await mount("## Budget");
		await settle();
		contentOf(container).focus();
		toolButton(container, "Paragraph").click();
		await settle();
		expect(ytext.toString()).toBe("Budget");
		toolButton(container, "Subheading").click();
		await settle();
		expect(ytext.toString()).toBe("### Budget");
		toolButton(container, "Sub-subheading").click();
		await settle();
		expect(ytext.toString()).toBe("#### Budget");
		toolButton(container, "Agenda item").click();
		await settle();
		expect(ytext.toString()).toBe("## Budget");
	});

	it("wraps the selected text in bold and in code", async () => {
		const { container, ytext } = await mount("Body");
		await settle();
		await focusAtStart(container);
		await userEvent.keyboard(
			"{Shift>}{ArrowRight}{ArrowRight}{ArrowRight}{/Shift}",
		);
		await settle();
		toolButton(container, "Bold").click();
		await settle();
		expect(ytext.toString()).toBe("**Bod**y");
	});

	it("tells the user that formatting works within one block when the selection spans blocks", async () => {
		const { container, ytext } = await mount("A\n\nB");
		await settle();
		await focusAtStart(container);
		await userEvent.keyboard("{Shift>}{ArrowDown}{ArrowDown}{/Shift}");
		await settle();
		toolButton(container, "Italic").click();
		await settle();
		expect(ytext.toString()).toBe("A\n\nB");
		expect(container.querySelector('[role="status"]')?.textContent).toContain(
			"within one block",
		);
	});

	it("puts a pair of markers at the caret when nothing is selected", async () => {
		const { container, ytext } = await mount("Body");
		await settle();
		await focusAtStart(container);
		toolButton(container, "Italic").click();
		await settle();
		expect(ytext.toString()).toBe("**Body");
	});

	it("makes a link of the selected text with a placeholder address", async () => {
		const { container, ytext } = await mount("Body");
		await settle();
		await focusAtStart(container);
		await userEvent.keyboard("{Shift>}{ArrowRight}{ArrowRight}{/Shift}");
		await settle();
		toolButton(container, "Link").click();
		await settle();
		expect(ytext.toString()).toBe("[Bo](https://)dy");
	});

	it("toggles list, quote and task prefixes on the current block", async () => {
		const { container, ytext } = await mount("Body");
		await settle();
		contentOf(container).focus();
		toolButton(container, "Bullet list").click();
		await settle();
		expect(ytext.toString()).toBe("- Body");
		toolButton(container, "Quote").click();
		await settle();
		expect(ytext.toString()).toBe("> - Body");
		toolButton(container, "Quote").click();
		await settle();
		expect(ytext.toString()).toBe("- Body");
		toolButton(container, "Numbered list").click();
		await settle();
		expect(ytext.toString()).toBe("1. - Body");
		toolButton(container, "Task list").click();
		await settle();
		expect(ytext.toString()).toBe("- [ ] 1. - Body");
	});

	it("inserts a table and a rule after the current block", async () => {
		const { container, ytext } = await mount("Body");
		await settle();
		contentOf(container).focus();
		toolButton(container, "Table").click();
		await settle();
		expect(ytext.toString().startsWith("Body\n\n| Column | Column |")).toBe(
			true,
		);
		toolButton(container, "Horizontal rule").click();
		await settle();
		expect(ytext.toString().startsWith("Body\n\n---\n\n| Column")).toBe(true);
	});

	it("undoes and redoes this client's edits with the toolbar", async () => {
		const { container, ytext } = await mount("Body");
		await settle();
		await focusAtStart(container);
		await userEvent.keyboard("x");
		await settle();
		expect(ytext.toString()).toBe("xBody");
		toolButton(container, "Undo").click();
		await settle();
		expect(ytext.toString()).toBe("Body");
		toolButton(container, "Redo").click();
		await settle();
		expect(ytext.toString()).toBe("xBody");
	});

	it("undoes and redoes this client's edits with the keyboard", async () => {
		const { container, ytext } = await mount("Body");
		await settle();
		await focusAtStart(container);
		await userEvent.keyboard("x");
		await settle();
		expect(ytext.toString()).toBe("xBody");
		await userEvent.keyboard("{Control>}z{/Control}");
		await settle();
		expect(ytext.toString()).toBe("Body");
		await userEvent.keyboard("{Control>}y{/Control}");
		await settle();
		expect(ytext.toString()).toBe("xBody");
		await userEvent.keyboard("{Control>}z{/Control}");
		await settle();
		await userEvent.keyboard("{Control>}{Shift>}z{/Shift}{/Control}");
		await settle();
		expect(ytext.toString()).toBe("xBody");
	});

	it("opens the Insert menu with its button, moves between its entries and closes it with Escape", async () => {
		const { container } = await mount("Body");
		await settle();
		contentOf(container).focus();
		toolButton(container, "Insert").click();
		await settle();
		const menu = container.querySelector<HTMLElement>('[role="menu"]');
		expect(menu?.getAttribute("aria-label")).toBe(
			m.visual_editor_insert_menu(),
		);
		const items = Array.from(
			container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
		);
		expect(document.activeElement).toBe(items[0]);
		await userEvent.keyboard("{ArrowDown}");
		expect(document.activeElement).toBe(items[1]);
		await userEvent.keyboard("{ArrowUp}{ArrowUp}");
		expect(document.activeElement).toBe(items[items.length - 1]);
		await userEvent.keyboard("{Home}");
		expect(document.activeElement).toBe(items[0]);
		await userEvent.keyboard("{End}");
		expect(document.activeElement).toBe(items[items.length - 1]);
		await userEvent.keyboard("{Escape}");
		await settle();
		expect(container.querySelector('[role="menu"]')).toBeNull();
		expect(document.activeElement).toBe(toolButton(container, "Insert"));
	});

	it("closes the Insert menu with its button when it is open", async () => {
		const { container } = await mount("Body");
		await settle();
		contentOf(container).focus();
		toolButton(container, "Insert").click();
		await settle();
		toolButton(container, "Insert").click();
		await settle();
		expect(container.querySelector('[role="menu"]')).toBeNull();
	});

	it("inserts a chosen plugin block after the current block", async () => {
		const { container, ytext } = await mount("Body");
		await settle();
		contentOf(container).focus();
		toolButton(container, "Insert").click();
		await settle();
		menuItem(container, "test:motions", m.visual_editor_rule()).click();
		await settle();
		expect(ytext.toString()).toBe("Body\n\n```motion\n```");
	});

	it("replaces an empty paragraph with the chosen block", async () => {
		const { container, ytext } = await mount("");
		await settle();
		contentOf(container).focus();
		toolButton(container, "Insert").click();
		await settle();
		menuItem(container, "test:motions", m.visual_editor_rule()).click();
		await settle();
		expect(ytext.toString()).toBe("```motion\n```");
	});

	it("opens the block palette with a slash, picks a block in the empty line, and closes on Escape", async () => {
		const { container, ytext } = await mount("");
		await settle();
		contentOf(container).focus();
		await userEvent.keyboard("/");
		await settle();
		const palette = container.querySelector<HTMLElement>(
			'[role="menu"][aria-label="Insert a block"]',
		);
		expect(palette).not.toBeNull();
		menuItem(container, "core", m.visual_editor_bullets()).click();
		await settle();
		expect(ytext.toString()).toBe("- ");
		expect(container.querySelector('[role="menu"]')).toBeNull();
	});

	it("closes the palette with Escape and focuses the text again", async () => {
		const { container } = await mount("");
		await settle();
		contentOf(container).focus();
		await userEvent.keyboard("/");
		await settle();
		await userEvent.keyboard("{Escape}");
		await settle();
		expect(container.querySelector('[role="menu"]')).toBeNull();
		expect(document.activeElement).toBe(contentOf(container));
	});

	it("expands a shorthand line with a warning about a key the type does not have", async () => {
		const { container, ytext } = await mount("todo color:red Send");
		await settle();
		contentOf(container).focus();
		await userEvent.keyboard("{End}");
		await userEvent.keyboard("{Tab}");
		await settle();
		expect(ytext.toString()).toContain("Send");
		expect(container.querySelector('[role="status"]')?.textContent).toContain(
			"expanded",
		);
	});

	it("reports a shorthand line that cannot be expanded and leaves the text as it was", async () => {
		const { container, ytext } = await mount("todo status:nonsense Send");
		await settle();
		contentOf(container).focus();
		await userEvent.keyboard("{End}");
		await userEvent.keyboard("{Tab}");
		await settle();
		expect(ytext.toString()).toBe("todo status:nonsense Send");
		expect(container.querySelector('[role="status"]')?.textContent).toContain(
			"cannot be expanded",
		);
	});

	it("does not expand Tab on a line that names no block type", async () => {
		const { container, ytext } = await mount("Plain line");
		await settle();
		contentOf(container).focus();
		await userEvent.keyboard("{End}");
		await userEvent.keyboard("{Tab}");
		await settle();
		expect(ytext.toString()).toBe("Plain line");
	});

	it("moves an agenda item up with its button, and disables the first item's up and the last item's down", async () => {
		const { container, ytext } = await mount("## One\n\nA\n\n## Two\n\nB\n");
		await settle();
		const ups = Array.from(
			container.querySelectorAll<HTMLButtonElement>(
				'button[aria-label^="Move agenda item up: "]',
			),
		);
		const downs = Array.from(
			container.querySelectorAll<HTMLButtonElement>(
				'button[aria-label^="Move agenda item down: "]',
			),
		);
		expect(ups[0]?.disabled).toBe(true);
		expect(downs[1]?.disabled).toBe(true);
		ups[1]?.click();
		await settle();
		expect(ytext.toString()).toBe("## Two\n\nB\n\n## One\n\nA\n");
	});

	it("moves between the toolbar buttons from the first one to the Insert button with ArrowLeft", async () => {
		const { container } = await mount("Body");
		await settle();
		const tools = Array.from(
			container.querySelectorAll<HTMLButtonElement>(".visual-tool"),
		);
		tools[0]?.focus();
		await userEvent.keyboard("{ArrowLeft}");
		expect(document.activeElement).toBe(toolButton(container, "Insert"));
	});

	it("marks the current block internal from the Internal tool and announces it", async () => {
		const { container } = await mount("Body");
		await settle();
		contentOf(container).focus();
		toolButton(container, "Internal").click();
		await settle();
		expect(container.querySelector('[role="status"]')?.textContent).toContain(
			m.visual_editor_internal_on(),
		);
	});
});

describe("VisualEditor keys and menu edges", () => {
	it("moves the toolbar's focus around its ends, and ignores keys it does not use", async () => {
		const { container } = await mount("Body");
		await settle();
		const tools = Array.from(
			container.querySelectorAll<HTMLButtonElement>(".visual-tool"),
		);
		tools[1]?.focus();
		await userEvent.keyboard("{ArrowLeft}");
		expect(document.activeElement).toBe(tools[0]);
		tools[tools.length - 1]?.focus();
		await userEvent.keyboard("{ArrowRight}");
		expect(document.activeElement).toBe(tools[0]);
		tools[0]?.focus();
		await userEvent.keyboard("a");
		expect(document.activeElement).toBe(tools[0]);
	});

	it("applies the Code tool to the selected text", async () => {
		const { container, ytext } = await mount("Body");
		await settle();
		contentOf(container).focus();
		await userEvent.keyboard("{Home}{Shift>}{ArrowRight}{ArrowRight}{/Shift}");
		await settle();
		toolButton(container, "Code").click();
		await settle();
		expect(ytext.toString()).toBe("`Bo`dy");
	});

	it("leaves Tab to the browser on a block that is not a paragraph", async () => {
		const { container, ytext } = await mount("## Budget 2027 shorthand");
		await settle();
		contentOf(container).focus();
		await userEvent.keyboard("{Tab}");
		await settle();
		expect(ytext.toString()).toBe("## Budget 2027 shorthand");
	});

	it("ignores a key other than Escape and arrows in the Insert menu", async () => {
		const { container } = await mount("Body");
		await settle();
		contentOf(container).focus();
		toolButton(container, "Insert").click();
		await settle();
		await userEvent.keyboard("a");
		await settle();
		expect(container.querySelector('[role="menu"]')).not.toBeNull();
	});

	it("does not insert an entry that an internal part refuses, even when it is chosen", async () => {
		const { container, ytext } = await mount("## Budget {internal}\n\nBody");
		await settle();
		const paragraph =
			contentOf(container).querySelectorAll<HTMLElement>(
				".visual-paragraph",
			)[0];
		if (paragraph === undefined) throw new Error("no paragraph");
		await userEvent.click(paragraph);
		await settle();
		toolButton(container, "Insert").click();
		await settle();
		const motion = container.querySelector<HTMLButtonElement>(
			'[role="group"][aria-label="test:motions"] [role="menuitem"]',
		);
		motion?.click();
		await settle();
		expect(ytext.toString()).toBe("## Budget {internal}\n\nBody");
	});
});

describe("VisualEditor inherited marks", () => {
	it("leaves an inherited internal part alone when its Internal tool is pressed", async () => {
		const { container, ytext } = await mount("## Budget {internal}\n\nBody");
		await settle();
		const paragraph =
			contentOf(container).querySelectorAll<HTMLElement>(
				".visual-paragraph",
			)[0];
		if (paragraph === undefined) throw new Error("no paragraph");
		await userEvent.click(paragraph);
		await settle();
		toolButton(container, "Internal").click();
		await settle();
		expect(ytext.toString()).toBe("## Budget {internal}\n\nBody");
	});
});

describe("VisualEditor front matter", () => {
	it("writes a change of the protocol's front matter form into the text and keeps its comments", async () => {
		const connected = room(
			"---\n# the meeting\ntitle: Annual # short\n---\n\n# Welcome\n",
		);
		const screen = await render(VisualEditor, {
			ytext: connected.ytext,
			awareness: connected.awareness,
			registry,
			user,
			locale: "en",
			timeZone: "UTC",
			frontMatterSchema: v.object({ title: v.string() }),
		});
		await settle();
		const title = (
			screen.container as HTMLElement
		).querySelector<HTMLInputElement>('[data-key="title"]');
		if (title === null) throw new Error("no title field");
		expect(title.value).toBe("Annual");
		title.value = "Budget";
		title.dispatchEvent(new Event("change"));
		await settle();
		expect(connected.ytext.toString()).toBe(
			"---\n# the meeting\ntitle: Budget # short\n---\n\n# Welcome\n",
		);
	});
});

describe("VisualEditor, read-only", () => {
	it("refuses typing and edits, disables its tools, and still shows the collaborators' changes", async () => {
		const connected = room("Kept text");
		const screen = await render(VisualEditor, {
			ytext: connected.ytext,
			awareness: connected.awareness,
			registry,
			user,
			locale: "en",
			timeZone: "UTC",
			readOnly: true,
		});
		const container = screen.container as HTMLElement;
		await settle();
		contentOf(container).focus();
		await userEvent.keyboard("x");
		await settle();
		expect(connected.ytext.toString()).toBe("Kept text");
		const bold = toolButton(container, "Bold");
		expect(bold.getAttribute("aria-disabled")).toBe("true");
		bold.click();
		await settle();
		expect(connected.ytext.toString()).toBe("Kept text");
		const insert = Array.from(
			container.querySelectorAll<HTMLButtonElement>(".visual-tool"),
		).find((button) => button.getAttribute("aria-haspopup") === "menu");
		expect(insert?.getAttribute("aria-disabled")).toBe("true");
		insert?.click();
		await settle();
		expect(container.querySelector('[role="menu"]')).toBeNull();
		connected.ytext.doc!.transact(() => connected.ytext.insert(0, "Ben: "));
		await settle();
		expect(contentOf(container).textContent).toContain("Ben: Kept text");
		await expectNoAxeViolations(container);
		screen.unmount();
	});

	it("is editable again when the page turns read-only off", async () => {
		const connected = room("Text");
		const screen = await render(VisualEditor, {
			ytext: connected.ytext,
			awareness: connected.awareness,
			registry,
			user,
			locale: "en",
			timeZone: "UTC",
			readOnly: true,
		});
		const container = screen.container as HTMLElement;
		await settle();
		await screen.rerender({ readOnly: false });
		await settle();
		expect(
			toolButton(container, "Bold").getAttribute("aria-disabled"),
		).toBeNull();
		contentOf(container).focus();
		await userEvent.keyboard("x");
		await settle();
		expect(connected.ytext.toString()).toBe("xText");
		await screen.rerender({ readOnly: true });
		await settle();
		await userEvent.keyboard("y");
		await settle();
		expect(connected.ytext.toString()).toBe("xText");
		screen.unmount();
	});
});

describe("VisualEditor, attachment picker", () => {
	async function openImagePicker(container: HTMLElement): Promise<void> {
		const paragraph =
			contentOf(container).querySelectorAll<HTMLElement>(
				".visual-paragraph",
			)[0];
		if (paragraph === undefined) throw new Error("no paragraph");
		await userEvent.click(paragraph);
		await settle();
		toolButton(container, "Insert").click();
		await settle();
		const image = Array.from(
			container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
		).find((item) => item.textContent?.trim() === m.visual_editor_image());
		if (image === undefined) throw new Error("no image entry");
		image.click();
		await settle();
	}

	it("closes the picker with Escape and returns the focus to the editor", async () => {
		const { container, ytext } = await mount("Intro\n", {
			attachments: [
				{ name: "plan.png", access: "internal", mime: "image/png" },
			],
		});
		await openImagePicker(container);
		expect(document.querySelector("dialog[open]")).not.toBeNull();
		await userEvent.keyboard("{Escape}");
		await settle();
		expect(document.querySelector("dialog[open]")).toBeNull();
		expect(contentOf(container).contains(document.activeElement)).toBe(true);
		expect(ytext.toString()).toBe("Intro\n");
	});

	it("inserts the image the picker chooses as a Markdown image, with its name encoded", async () => {
		const { container, ytext } = await mount("Intro\n", {
			attachments: [
				{ name: "plan one.png", access: "internal", mime: "image/png" },
			],
		});
		await openImagePicker(container);
		const choice = Array.from(
			document.querySelectorAll<HTMLButtonElement>("dialog button"),
		).find((button) => button.textContent?.trim() === "plan one.png");
		if (choice === undefined) throw new Error("no picker choice");
		choice.click();
		await settle();
		expect(ytext.toString()).toContain("![](plan%20one.png)");
	});
});

describe("VisualEditor, shorthand ghost preview", () => {
	function ghostOf(container: HTMLElement): Element | null {
		return container.querySelector(".visual-shorthand-ghost");
	}

	it("shows the expansion after the caret at the end of a shorthand line, hidden from assistive technology, without changing the text", async () => {
		const { container, ytext } = await mount("todo Send minutes");
		await settle();
		contentOf(container).focus();
		await userEvent.keyboard("{End}");
		await settle();
		const ghost = ghostOf(container);
		expect(ghost?.textContent).toContain("Send minutes");
		expect(ghost?.getAttribute("aria-hidden")).toBe("true");
		expect(ytext.toString()).toBe("todo Send minutes");
	});

	it("updates the ghost while the shorthand line is typed", async () => {
		const { container } = await mount("todo Send");
		await settle();
		contentOf(container).focus();
		await userEvent.keyboard("{End}");
		await userEvent.keyboard(" minutes");
		await settle();
		expect(ghostOf(container)?.textContent).toContain("minutes");
	});

	it("shows no ghost when the caret is not at the end of the line", async () => {
		const { container } = await mount("todo Send minutes");
		await settle();
		contentOf(container).focus();
		await userEvent.keyboard("{Home}");
		await settle();
		expect(ghostOf(container)).toBeNull();
	});

	it("shows no ghost while text is selected", async () => {
		const { container } = await mount("todo Send minutes");
		await settle();
		contentOf(container).focus();
		await userEvent.keyboard("{End}{Shift>}{ArrowLeft}{/Shift}");
		await settle();
		expect(ghostOf(container)).toBeNull();
	});

	it("shows no ghost on a line that is not shorthand, or that cannot expand", async () => {
		const plain = await mount("Plain line");
		await settle();
		contentOf(plain.container).focus();
		await userEvent.keyboard("{End}");
		await settle();
		expect(ghostOf(plain.container)).toBeNull();

		const failing = await mount("todo status:nonsense Send");
		await settle();
		contentOf(failing.container).focus();
		await userEvent.keyboard("{End}");
		await settle();
		expect(ghostOf(failing.container)).toBeNull();
	});

	it("shows no ghost on a block that is not a paragraph", async () => {
		const { container } = await mount("## Budget 2027 shorthand");
		await settle();
		contentOf(container).focus();
		await userEvent.keyboard("{End}");
		await settle();
		expect(ghostOf(container)).toBeNull();
	});

	it("hides the ghost when the editor turns read-only", async () => {
		const connected = room("todo Send minutes");
		const screen = await render(VisualEditor, {
			ytext: connected.ytext,
			awareness: connected.awareness,
			registry,
			user,
			locale: "en",
			timeZone: "UTC",
		});
		const container = screen.container as HTMLElement;
		await settle();
		contentOf(container).focus();
		await userEvent.keyboard("{End}");
		await settle();
		expect(ghostOf(container)).not.toBeNull();
		await screen.rerender({ readOnly: true });
		await settle();
		expect(ghostOf(container)).toBeNull();
	});
});

describe("VisualEditor, Tab on a shorthand line", () => {
	it("leaves a shorthand line alone and moves the focus when the caret is not at its end", async () => {
		const { container, ytext } = await mount("todo Send minutes");
		await settle();
		contentOf(container).focus();
		await userEvent.keyboard("{Home}");
		await userEvent.keyboard("{Tab}");
		await settle();
		expect(ytext.toString()).toBe("todo Send minutes");
		expect(document.activeElement).not.toBe(contentOf(container));
	});
});

/** The text as the editor shows it: the content of each block that is not hidden. */
function blocksOf(container: HTMLElement): string[] {
	return Array.from(
		contentOf(container).querySelectorAll<HTMLElement>(
			":scope > .visual-block:not([hidden])",
		),
		(block) =>
			block.querySelector(":scope > :is(p, pre, h1, h2, h3, h4)")
				?.textContent ?? "",
	);
}

describe("writing with the keyboard only", () => {
	const START = "{Control>}{Home}{/Control}";
	const END = "{Control>}{End}{/Control}";

	/** Focuses the text of an editor and presses keys, letting the view follow each entry. */
	async function write(text: string, ...keys: string[]) {
		const mounted = await mount(text);
		await settle();
		contentOf(mounted.container).focus();
		for (const key of keys) {
			await userEvent.keyboard(key);
			await settle();
		}
		return { ...mounted, text: () => mounted.ytext.toString() };
	}

	it.each([
		["after the last block", "A", [END, "{Enter}", "xy"], "A\n\nxy"],
		["before the first block", "# A", [START, "{Enter}", "x"], "x\n\n# A"],
		["after a list", "- A", [END, "{Enter}", "x"], "- A\n\nx"],
		["once, however often", "A", [END, "{Enter}{Enter}", "x"], "A\n\nx"],
		[
			"inside a paragraph",
			"One two",
			[`${START}{ArrowRight>3/}`, "{Enter}", "x"],
			"One\n\nxtwo",
		],
		[
			"inside another block, as a new line",
			"- a\n- b",
			[`${END}{ArrowLeft}`, "{Enter}", "x"],
			"- a\n- \nxb",
		],
	])("starts a paragraph with Enter %s", async (_name, text, keys, result) => {
		const editor = await write(text, ...keys);
		expect(editor.text()).toBe(result);
	});

	it("shows the empty line until the caret leaves it, and opens the palette on it", async () => {
		const { container, text } = await write(
			"A\n\nB",
			`${START}{End}`,
			"{Enter}",
		);
		expect(blocksOf(container)).toEqual(["A", "", "B"]);
		await userEvent.keyboard("/");
		await settle();
		expect(container.querySelector('[role="menu"]')).not.toBeNull();
		await userEvent.keyboard("{Escape}");
		await settle();
		expect(blocksOf(container)).toEqual(["A", "", "B"]);
		await userEvent.keyboard("{ArrowDown}");
		await settle();
		expect(blocksOf(container)).toEqual(["A", "B"]);
		expect(text()).toBe("A\n\nB");
	});

	it("keeps the empty line under a pressed mouse button, so the text does not move", async () => {
		const { container } = await write("A\n\nB", `${START}{End}`, "{Enter}");
		const content = contentOf(container);
		content.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
		await userEvent.keyboard("{ArrowDown}");
		await settle();
		expect(blocksOf(container)).toEqual(["A", "", "B"]);
		window.dispatchEvent(new MouseEvent("mouseup"));
		await settle();
		expect(blocksOf(container)).toEqual(["A", "B"]);
	});

	it("expands a collapsed agenda item when Enter starts a line in it", async () => {
		const { container, text } = await write("## A\n\nHidden");
		container.querySelector<HTMLButtonElement>(".visual-fold-toggle")?.click();
		await settle();
		contentOf(container).focus();
		for (const keys of [`${START}{End}`, "{Enter}", "x"]) {
			await userEvent.keyboard(keys);
			await settle();
		}
		expect(text()).toBe("## A\n\nx\n\nHidden");
		expect(blocksOf(container)).toEqual(["A", "x", "Hidden"]);
	});

	it("gives the caret a line in a protocol that has only its front matter", async () => {
		const { text } = await write("---\ndate: 2026-01-01\n---\n", "x");
		expect(text()).toBe("---\ndate: 2026-01-01\n---\n\nx\n");
	});

	it.each([
		["a character in a heading", "## Ab\n\nC", [START, "xy"], "## xyAb\n\nC"],
		[
			"over the buttons of a heading",
			"Z\n\n## Ab",
			[START, "{ArrowRight>3/}", "x"],
			"Z\n\n## Axb",
		],
		[
			"back over them",
			"Z\n\n## Ab",
			[END, "{ArrowLeft>3/}", "x"],
			"Zx\n\n## Ab",
		],
		[
			"to the start of the text, behind the front matter",
			"---\ndate: 2026-01-01\n---\n\n## Ab",
			[END, START, "{ArrowLeft}", "x"],
			"---\ndate: 2026-01-01\n---\n\n## xAb",
		],
		[
			"to the start and the end with Cmd and the arrow keys",
			"A\n\nB",
			["{Meta>}{ArrowDown}{/Meta}", "x", "{Meta>}{ArrowUp}{/Meta}", "y"],
			"yA\n\nBx",
		],
	])("types %s", async (_name, text, keys, result) => {
		const editor = await write(text, ...keys);
		expect(editor.text()).toBe(result);
	});

	it.each([
		[
			"Backspace",
			"A\n\n## B\n\nC",
			[`${START}{ArrowDown}{Home}`, "{Backspace}", "x"],
			"AxB\n\nC",
		],
		["Delete", "A\n\nB", [`${START}{End}`, "{Delete}", "x"], "AxB"],
	])("joins two paragraphs with %s", async (_key, text, keys, result) => {
		const editor = await write(text, ...keys);
		expect(editor.text()).toBe(result);
	});

	it("does not join a paragraph with a list or the edge of the text", async () => {
		const editor = await write(
			"A\n\n- B",
			`${START}{Backspace}`,
			"{End}{Delete}",
		);
		expect(editor.text()).toBe("A\n\n- B");
	});

	it("leaves the characters and a selection inside a block to the browser", async () => {
		const editor = await write(
			"Abcd",
			END,
			"{Backspace}",
			"{Shift>}{ArrowLeft}{/Shift}",
			"{Delete}",
		);
		expect(editor.text()).toBe("Ab");
	});

	it.each([
		["Backspace", "{Backspace}", "Ax\n\nB"],
		["Delete", "{Delete}", "A\n\nxB"],
	])("closes the empty line with %s", async (_key, key, result) => {
		const editor = await write("A\n\nB", `${START}{End}`, "{Enter}", key, "x");
		expect(editor.text()).toBe(result);
	});

	it("keeps the empty line at the end of the text on Delete", async () => {
		const editor = await write("A", END, "{Enter}", "{Delete}", "x");
		expect(editor.text()).toBe("A\n\nx");
	});

	it("selects and deletes over several blocks", async () => {
		const editor = await write(
			"Ab\n\n## Cd\n\nE",
			`${START}{ArrowRight}`,
			"{Shift>}{ArrowRight>3/}{/Shift}",
			"{Backspace}",
		);
		expect(editor.text()).toBe("Ad\n\nE");
	});

	it("selects all of the text and keeps the front matter", async () => {
		const editor = await write(
			"---\ndate: 2026-01-01\n---\n\nAb\n\n- C",
			"{Control>}a{/Control}",
			"x",
		);
		expect(editor.text()).toBe("---\ndate: 2026-01-01\n---\n\nx");
	});

	it("passes over a collapsed section", async () => {
		const { container, text } = await write("## A\n\nHidden\n\n## B");
		container.querySelector<HTMLButtonElement>(".visual-fold-toggle")?.click();
		await settle();
		contentOf(container).focus();
		for (const keys of [`${START}{End}`, "{ArrowRight}", "x"]) {
			await userEvent.keyboard(keys);
			await settle();
		}
		expect(text()).toBe("## A\n\nHidden\n\n## xB");
	});

	it("moves an agenda item on with the same key, and keeps the focus on its buttons", async () => {
		const { container, text } = await write("## A\n\n## B\n\n## C");
		const focused = () => document.activeElement?.getAttribute("aria-label");
		container
			.querySelector<HTMLButtonElement>(
				'[aria-label="Move agenda item down: A"]',
			)
			?.focus();
		await userEvent.keyboard("{Enter}");
		await settle();
		expect(focused()).toBe("Move agenda item down: A");
		await userEvent.keyboard("{Enter}");
		await settle();
		expect(text().trim()).toBe("## B\n\n## C\n\n## A");
		// The last item cannot go further down: its other button has the focus.
		expect(focused()).toBe("Move agenda item up: A");
		await userEvent.keyboard("{Enter}");
		await settle();
		expect(focused()).toBe("Move agenda item up: A");
	});
});

describe("VisualEditor tag completion", () => {
	const tags = ["Budget", "Bylaws", "agenda", "Budget"];

	/** Mounts the editor on a text, with the caret at its end, and types the keys there. */
	async function typeAtEnd(text: string, keys: string) {
		const mounted = await mount(text, { tags });
		await settle();
		contentOf(mounted.container).focus();
		await userEvent.keyboard("{End}");
		await userEvent.keyboard(keys);
		await settle();
		return mounted;
	}

	/** The options of the open tag menu, as their text. */
	function optionsOf(container: HTMLElement): string[] {
		return Array.from(
			container.querySelectorAll<HTMLElement>('[role="option"]'),
		).map((option) => option.textContent?.trim() ?? "");
	}

	it("offers the distinct tags that start with the typed letters, named and linked to the text", async () => {
		const { container } = await typeAtEnd("Plan", " #b");
		const list = container.querySelector<HTMLElement>('[role="listbox"]');
		expect(list?.getAttribute("aria-label")).toBe(m.visual_editor_tags_label());
		expect(optionsOf(container)).toEqual(["#Budget", "#Bylaws"]);
		const first = container.querySelector<HTMLElement>('[role="option"]');
		expect(first?.getAttribute("aria-selected")).toBe("true");
		const content = contentOf(container);
		expect(content.getAttribute("aria-controls")).toBe(list?.id);
		expect(content.getAttribute("aria-activedescendant")).toBe(first?.id);
		await expectNoAxeViolations(container);
	});

	it("narrows the list as the letters are typed, so a shorter list is shown in place", async () => {
		const { container } = await typeAtEnd("Plan", " #");
		expect(optionsOf(container)).toEqual(["#Budget", "#Bylaws", "#agenda"]);
		await userEvent.keyboard("a");
		await settle();
		expect(optionsOf(container)).toEqual(["#agenda"]);
	});

	it("moves the active tag with the arrows and completes it with Enter, with the caret after it", async () => {
		const { container, ytext } = await typeAtEnd("Plan", " #");
		expect(optionsOf(container)).toEqual(["#Budget", "#Bylaws", "#agenda"]);
		await userEvent.keyboard("{ArrowDown}");
		await settle();
		expect(contentOf(container).getAttribute("aria-activedescendant")).toMatch(
			/-1$/,
		);
		await userEvent.keyboard("{Enter}");
		await settle();
		expect(ytext.toString()).toBe("Plan #Bylaws");
		expect(container.querySelector('[role="listbox"]')).toBeNull();
		await userEvent.keyboard(" x");
		await settle();
		expect(ytext.toString()).toBe("Plan #Bylaws x");
	});

	it("wraps the active tag around with ArrowUp and completes it with Tab", async () => {
		const { container, ytext } = await typeAtEnd("Plan", " #");
		await userEvent.keyboard("{ArrowUp}");
		await settle();
		expect(contentOf(container).getAttribute("aria-activedescendant")).toMatch(
			/-2$/,
		);
		await userEvent.keyboard("{Tab}");
		await settle();
		expect(ytext.toString()).toBe("Plan #agenda");
	});

	it("keeps the active tag when the collaborators' state changes while the menu is open", async () => {
		const { container, awareness } = await typeAtEnd("Plan", " #");
		await userEvent.keyboard("{ArrowDown}");
		await settle();
		awareness.setLocalStateField("probe", 1);
		await settle();
		expect(contentOf(container).getAttribute("aria-activedescendant")).toMatch(
			/-1$/,
		);
	});

	it("completes a tag with a click on it, and keeps the focus in the text", async () => {
		const { container, ytext } = await typeAtEnd("Plan", " #b");
		const option =
			container.querySelectorAll<HTMLElement>('[role="option"]')[1];
		await userEvent.click(option as HTMLElement);
		await settle();
		expect(ytext.toString()).toBe("Plan #Bylaws");
		expect(container.querySelector('[role="listbox"]')).toBeNull();
	});

	it("closes with Escape, and does not reopen for the same # until the caret leaves it", async () => {
		const { container, ytext } = await typeAtEnd("Plan", " #b");
		await userEvent.keyboard("{Escape}");
		await settle();
		expect(container.querySelector('[role="listbox"]')).toBeNull();
		await userEvent.keyboard("u");
		await settle();
		expect(container.querySelector('[role="listbox"]')).toBeNull();
		await userEvent.keyboard(" #");
		await settle();
		expect(optionsOf(container)).toEqual(["#Budget", "#Bylaws", "#agenda"]);
		expect(ytext.toString()).toBe("Plan #bu #");
	});

	it("closes when the text loses the focus", async () => {
		const { container } = await typeAtEnd("Plan", " #");
		expect(container.querySelector('[role="listbox"]')).not.toBeNull();
		contentOf(container).blur();
		await settle();
		expect(container.querySelector('[role="listbox"]')).toBeNull();
	});

	it("leaves a key with a modifier to the editor and takes no Shift+Tab", async () => {
		const { container, ytext } = await typeAtEnd("Plan", " #");
		await userEvent.keyboard("{Control>}{ArrowDown}{/Control}");
		await settle();
		expect(container.querySelector('[role="listbox"]')).not.toBeNull();
		expect(ytext.toString()).toBe("Plan #");
		await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
		await settle();
		expect(ytext.toString()).toBe("Plan #");
	});

	it("offers no menu for a word that matches no tag, a selected range, or a read-only editor", async () => {
		const unmatched = await typeAtEnd("Plan", " #zz");
		expect(unmatched.container.querySelector('[role="listbox"]')).toBeNull();

		const selected = await mount("Plan #bu", { tags, goTo: { offset: 8 } });
		await settle();
		expect(selected.container.querySelector('[role="listbox"]')).not.toBeNull();
		await userEvent.keyboard("{Control>}a{/Control}");
		await settle();
		expect(selected.container.querySelector('[role="listbox"]')).toBeNull();

		const readable = await mount("Plan #", {
			tags,
			readOnly: true,
			goTo: { offset: 6 },
		});
		await settle();
		expect(readable.container.querySelector('[role="listbox"]')).toBeNull();
	});
});

describe("the tools of plugins in the visual editor", () => {
	const show = async (extra: Record<string, unknown> = {}) => {
		const { ytext, awareness } = room("Body");
		const screen = await render(Provide, {
			props: {
				runtime: runtimeWithSlots({
					"editor.toolbar.insert": EditorTools,
					"editor.toolbar.extra": Marker,
				}),
				target: VisualEditor as never,
				props: {
					ytext,
					awareness,
					registry,
					user,
					locale: "en",
					timeZone: "UTC",
					protocolId: "p-1",
					...extra,
				},
			},
		});
		await settle();
		return { container: screen.container as HTMLElement, ytext };
	};
	const stops = (container: HTMLElement) =>
		[...container.querySelectorAll<HTMLElement>(".visual-tool")]
			.filter((tool) => tool.tabIndex === 0)
			.map((tool) => tool.textContent?.trim());

	it("ends the toolbar with what plugins add to its end", async () => {
		const { container } = await show();
		const toolbar = container.querySelector('[role="toolbar"]')!;
		expect(toolbar.lastElementChild?.matches("[data-text]")).toBe(true);
	});

	it("shares the toolbar's one tab stop and arrow keys with them", async () => {
		const { container } = await show();
		toolButton(container, "Insert").focus();
		await userEvent.keyboard("{ArrowRight}");
		expect(document.activeElement).toBe(toolButton(container, "Add"));
		expect(stops(container)).toEqual(["Add"]);
		await userEvent.keyboard("{End}");
		expect(document.activeElement).toBe(toolButton(container, "Leave"));
		await expectNoAxeViolations(container);
	});

	it("gives the tab stop back to the first tool when the tool that had it goes", async () => {
		const { container } = await show();
		const first = container.querySelector(".visual-tool")!.textContent!.trim();
		toolButton(container, "Leave").focus();
		await userEvent.keyboard("{Enter}");
		await settle();
		expect(stops(container)).toEqual([first]);
	});

	it("keeps the tab stop where it is when another tool goes", async () => {
		const { container } = await show();
		toolButton(container, "Mark").focus();
		// A click by script does not move the focus.
		toolButton(container, "Leave").click();
		await settle();
		expect(stops(container)).toEqual(["Mark"]);
	});

	it("lets them insert text and show a pressed state", async () => {
		const { container, ytext } = await show();
		contentOf(container).focus();
		toolButton(container, "Add").click();
		await settle();
		expect(ytext.toString()).toBe("Body\n\nFrom p-1 in visual");
		const mark = toolButton(container, "Mark");
		expect(mark.getAttribute("aria-pressed")).toBe("false");
		mark.click();
		await settle();
		expect(mark.getAttribute("aria-pressed")).toBe("true");
	});

	it("keeps a read-only text as it is, whatever a tool does", async () => {
		const { container, ytext } = await show({ readOnly: true });
		const tool = toolButton(container, "Add");
		expect(tool.getAttribute("aria-disabled")).toBe("true");
		tool.click();
		toolButton(container, "Force").click();
		await settle();
		expect(ytext.toString()).toBe("Body");
	});
});

describe("VisualEditor, extended by plugins", () => {
	const TODO = "## One\n\n```todo\n---\nstatus: open\n---\nCall Max\n```\n";
	const show = async (
		register: (editor: UiExtensions["editor"]) => void,
		extra: Record<string, unknown> = {},
	) => {
		const { ytext, awareness } = room(TODO);
		const props = {
			ytext,
			awareness,
			registry,
			user,
			locale: "en",
			timeZone: "UTC",
			protocolId: "p-1",
			...extra,
		};
		const screen = await render(Provide, {
			props: {
				runtime: runtimeWithEditor(register),
				target: VisualEditor as never,
				props,
			},
		});
		await settle();
		return { screen, props, ytext, container: screen.container as HTMLElement };
	};
	const marked = (name: string) =>
		new pmState.Plugin({
			key: new pmState.PluginKey(name),
			props: { attributes: { [`data-${name}`]: "" } },
		});

	it("adds their plugins and views of block types, with what they need to know", async () => {
		let context: VisualEditorContext | undefined;
		const { container, ytext, screen, props } = await show((editor) =>
			editor.extension({
				visual: async () => ({
					default: (given) => {
						context = given;
						return {
							plugins: [marked("acme")],
							nodeViews: {
								todo: (_node, _view, getPos) => {
									const dom = document.createElement("button");
									dom.textContent = "Finish";
									dom.onclick = () => given.setField(getPos, "status", "done");
									return { dom };
								},
							},
						};
					},
				}),
			}),
		);
		expect(contentOf(container).hasAttribute("data-acme")).toBe(true);
		expect(context).toMatchObject({
			protocolId: "p-1",
			locale: "en",
			timeZone: "UTC",
		});
		expect(context!.isReadOnly()).toBe(false);
		await expect(callOf(context!)).resolves.toEqual([
			"acme:notes",
			"list",
			{ of: "p-1" },
		]);
		context!.announce("Said by a plugin");
		await expect
			.element(screen.getByText("Said by a plugin"))
			.toBeInTheDocument();
		await screen.getByRole("button", { name: "Finish" }).click();
		expect(ytext.toString()).toBe(TODO.replace("open", "done"));
		// `render` takes a lone `props` as the wrapper of the props, so the component's own `props` stands inside it.
		await screen.rerender({
			props: { props: { ...props, readOnly: true } },
		} as never);
		expect(context!.isReadOnly()).toBe(true);
	});

	it("leaves out what does not work, and keeps the rest and the editor", async () => {
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		const plugin = marked("acme");
		const { container, ytext } = await show((editor) => {
			editor.extension({
				visual: async () => ({ default: () => ({ plugins: [plugin] }) }),
			});
			// The same key twice cannot be used in one editor.
			editor.extension({
				visual: async () => ({
					default: () => ({ plugins: [plugin, marked("twice")] }),
				}),
			});
			editor.extension({
				visual: async () => ({
					default: () => ({
						nodeViews: {
							todo: () => {
								throw new Error("no view");
							},
						},
					}),
				}),
			});
		});
		const content = contentOf(container);
		expect(content.hasAttribute("data-acme")).toBe(true);
		expect(content.hasAttribute("data-twice")).toBe(false);
		expect(content.querySelector(".visual-form")).not.toBeNull();
		expect(log.mock.calls.map(([, error]) => (error as Error).message)).toEqual(
			[expect.stringContaining("keyed plugin"), "no view"],
		);
		log.mockRestore();
		content.focus();
		await userEvent.keyboard("x");
		await settle();
		expect(ytext.toString()).toContain("x");
	});

	it("does not add an extension that arrives after the editor is gone", async () => {
		let arrive = () => {};
		const setup = vi.fn(() => ({ plugins: [marked("late")] }));
		const { screen, container } = await show((editor) =>
			editor.extension({
				visual: () =>
					new Promise((resolve) => {
						arrive = () => resolve({ default: setup });
					}),
			}),
		);
		const content = contentOf(container);
		await screen.unmount();
		arrive();
		await settle();
		expect(setup).toHaveBeenCalled();
		expect(content.hasAttribute("data-late")).toBe(false);
	});

	it("uses their control of a field, and the generated one without a protocol", async () => {
		const register = (editor: UiExtensions["editor"]) =>
			editor.fieldWidget("todo", "status", FieldProbe);
		const { screen, ytext, container } = await show(register);
		const field = screen.getByRole("textbox", { name: "status" });
		await expect.element(field).toHaveValue("open");
		await field.fill("done");
		await userEvent.keyboard("{Tab}");
		expect(ytext.toString()).toBe(TODO.replace("open", "done"));
		await expectNoAxeViolations(container);
		await screen.unmount();
		const without = await show(register, { protocolId: undefined });
		await expect
			.element(without.screen.getByRole("combobox", { name: "status" }))
			.toHaveValue("open");
	});

	it("shares its copies of the libraries with them", () => {
		expect(pmView.EditorView).toBe(EditorView);
	});
});
