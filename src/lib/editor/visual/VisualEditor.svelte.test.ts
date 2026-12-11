import * as Y from "@y/y";
import {
	Awareness,
	applyAwarenessUpdate,
	encodeAwarenessUpdate,
} from "@y/protocols/awareness";
import * as v from "valibot";
import { afterEach, describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolations } from "../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { m } from "#lib/i18n/generated/messages.js";
import { createSyntaxRegistry } from "#lib/syntax/registry.ts";
import VisualEditor from "./VisualEditor.svelte";

useLocale("en");

afterEach(() => new Promise((resolve) => setTimeout(resolve, 50)));

const registry = createSyntaxRegistry([
	{
		pluginId: "test:todos",
		contribution: {
			lang: "todo",
			bare: "markdown",
			body: "markdown",
			schema: v.object({ status: v.optional(v.string(), "open") }),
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
async function mount(text: string) {
	const connected = room(text);
	const screen = await render(VisualEditor, {
		ytext: connected.ytext,
		awareness: connected.awareness,
		registry,
		user,
		locale: "en",
		timeZone: "UTC",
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
			'button[aria-label="Move agenda item down"]',
		);
		down?.click();
		await settle();
		expect(ytext.toString()).toBe("## Two\n\nB\n\n## One\n\nA\n");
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

	it("expands a shorthand line with Tab", async () => {
		const { container, ytext } = await mount("todo Send minutes");
		await settle();
		contentOf(container).focus();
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
