import * as Y from "@y/y";
import { Awareness } from "@y/protocols/awareness";
import * as v from "valibot";
import { afterEach, describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolations } from "../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { m } from "#lib/i18n/generated/messages.js";
import { createSyntaxRegistry } from "#lib/syntax/registry.ts";
import { createFoldStore, type FoldStore } from "../fold.svelte.ts";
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
			schema: v.object({}),
			insert: { label: m.visual_editor_rule as never, icon: "check", order: 1 },
		},
	},
]);

const TEXT = [
	"# Protocol",
	"",
	"## Welcome",
	"",
	"Hello there",
	"",
	"### Details",
	"",
	"Some detail",
	"",
	"```todo",
	"Write the minutes",
	"```",
	"",
	"## Decisions",
	"",
	"Decided",
].join("\n");

/**
 * Mounts the visual editor on a room. The editor makes its own fold store unless `withFolds` gives the
 * page's store, which then belongs to the test.
 */
async function mount(text = TEXT, withFolds?: (ytext: Y.Node) => FoldStore) {
	const doc = new Y.Doc();
	const ytext = doc.get("source") as Y.Node;
	ytext.insert(0, text);
	const awareness = new Awareness(doc);
	const folds = withFolds?.(ytext);
	const screen = await render(VisualEditor, {
		ytext,
		awareness,
		registry,
		user: { name: "Ada", color: "#2563eb" },
		locale: "en",
		timeZone: "UTC",
		folds,
	});
	return { ytext, folds, screen, container: screen.container as HTMLElement };
}

/** Waits for the view to take the latest state (its updates are synchronous, the DOM is not). */
async function settle(): Promise<void> {
	await new Promise((resolve) => setTimeout(resolve, 30));
}

/** The toggle of the heading whose line contains `title`. */
function toggleOf(container: HTMLElement, title: string): HTMLButtonElement {
	const heading = Array.from(
		container.querySelectorAll<HTMLElement>(".visual-heading"),
	).find((element) => element.textContent?.includes(title));
	const toggle = heading?.querySelector<HTMLButtonElement>(
		".visual-fold-toggle",
	);
	if (toggle === undefined || toggle === null)
		throw new Error(`no toggle for ${title}`);
	return toggle;
}

/** The text the editor shows: the blocks that are not hidden, as one string. */
function visibleText(container: HTMLElement): string {
	return Array.from(container.querySelectorAll<HTMLElement>(".ProseMirror > *"))
		.filter((element) => !element.hidden)
		.map((element) => element.textContent?.trim() ?? "")
		.join("|");
}

describe("the visual editor's folds", () => {
	it("gives each agenda item and subheading a toggle, and no toggle to the title", async () => {
		const { container } = await mount();
		await settle();
		expect(toggleOf(container, "Welcome").getAttribute("aria-expanded")).toBe(
			"true",
		);
		expect(toggleOf(container, "Details").getAttribute("aria-expanded")).toBe(
			"true",
		);
		const title = Array.from(
			container.querySelectorAll<HTMLElement>(".visual-heading"),
		).find((element) => element.textContent?.includes("Protocol"));
		expect(
			title?.querySelector(".visual-fold-toggle")?.hasAttribute("hidden"),
		).toBe(true);
	});

	it("collapses an agenda item with its subheadings, shows the summary and leaves the text alone", async () => {
		const { container, ytext } = await mount();
		await settle();
		const before = ytext.toString();
		toggleOf(container, "Welcome").click();
		await settle();
		const toggle = toggleOf(container, "Welcome");
		expect(toggle.getAttribute("aria-expanded")).toBe("false");
		expect(toggle.getAttribute("aria-label")).toBe(
			"Expand agenda item: Welcome",
		);
		const summary = container.querySelector(".visual-fold-summary");
		expect(summary?.textContent).toContain("1 subheading hidden");
		expect(summary?.textContent).toContain("5 lines hidden");
		expect(summary?.textContent).toContain("1 Horizontal rule");
		expect(toggle.getAttribute("aria-describedby")).toBe(summary?.id);
		expect(visibleText(container)).not.toContain("Some detail");
		expect(visibleText(container)).not.toContain("Hello there");
		expect(ytext.toString()).toBe(before);
	});

	it("expands again and shows the subheadings with their own state", async () => {
		const { container } = await mount();
		await settle();
		toggleOf(container, "Welcome").click();
		await settle();
		toggleOf(container, "Welcome").click();
		await settle();
		expect(toggleOf(container, "Welcome").getAttribute("aria-expanded")).toBe(
			"true",
		);
		expect(container.querySelector(".visual-fold-summary")).toBeNull();
		expect(visibleText(container)).toContain("Hello there");
	});

	it("keeps a collapsed subheading collapsed when its agenda item is expanded", async () => {
		const { container } = await mount();
		await settle();
		toggleOf(container, "Details").click();
		await settle();
		toggleOf(container, "Welcome").click();
		await settle();
		toggleOf(container, "Welcome").click();
		await settle();
		expect(toggleOf(container, "Details").getAttribute("aria-expanded")).toBe(
			"false",
		);
		expect(visibleText(container)).not.toContain("Some detail");
	});

	it("shows a collapse made through the page's store, as another pane makes it", async () => {
		const { container, folds } = await mount(TEXT, (ytext) =>
			createFoldStore(ytext, registry),
		);
		await settle();
		folds?.setCollapsed(TEXT.indexOf("## Decisions"), true);
		await settle();
		expect(toggleOf(container, "Decisions").getAttribute("aria-expanded")).toBe(
			"false",
		);
		folds?.expandAll();
		await settle();
		expect(toggleOf(container, "Decisions").getAttribute("aria-expanded")).toBe(
			"true",
		);
	});

	it("collapses and expands every heading with the toolbar, and says so", async () => {
		const { container } = await mount();
		await settle();
		toolButton(container, "Collapse all").click();
		await settle();
		expect(toggleOf(container, "Welcome").getAttribute("aria-expanded")).toBe(
			"false",
		);
		expect(toggleOf(container, "Details").getAttribute("aria-expanded")).toBe(
			"false",
		);
		expect(toggleOf(container, "Decisions").getAttribute("aria-expanded")).toBe(
			"false",
		);
		expect(visibleText(container)).not.toContain("Decided");
		toolButton(container, "Expand all").click();
		await settle();
		expect(toggleOf(container, "Welcome").getAttribute("aria-expanded")).toBe(
			"true",
		);
		expect(visibleText(container)).toContain("Decided");
	});

	it("collapses all with Ctrl+Alt+[ and expands all with Ctrl+Alt+], by the physical key", async () => {
		const { container } = await mount();
		await settle();
		const content = container.querySelector<HTMLElement>(
			".ProseMirror",
		) as HTMLElement;
		content.dispatchEvent(
			new KeyboardEvent("keydown", {
				code: "BracketLeft",
				key: "[",
				ctrlKey: true,
				altKey: true,
				bubbles: true,
				cancelable: true,
			}),
		);
		await settle();
		expect(toggleOf(container, "Decisions").getAttribute("aria-expanded")).toBe(
			"false",
		);
		content.dispatchEvent(
			new KeyboardEvent("keydown", {
				code: "BracketRight",
				key: "]",
				ctrlKey: true,
				altKey: true,
				bubbles: true,
				cancelable: true,
			}),
		);
		await settle();
		expect(toggleOf(container, "Decisions").getAttribute("aria-expanded")).toBe(
			"true",
		);
	});

	it("counts an edit made by another collaborator inside a collapsed section", async () => {
		const { container, ytext } = await mount();
		await settle();
		toggleOf(container, "Welcome").click();
		await settle();
		expect(
			container.querySelector(".visual-fold-summary")?.textContent,
		).toContain("5 lines hidden");
		const doc = ytext.doc as Y.Doc;
		const other = new Y.Doc();
		other.clientID = 99;
		Y.applyUpdate(other, Y.encodeStateAsUpdate(doc));
		const remote = other.get("source") as Y.Node;
		other.transact(() => {
			remote.insert(remote.toString().indexOf("Decided"), "A new point\n\n");
		});
		Y.applyUpdate(doc, Y.encodeStateAsUpdate(other, Y.encodeStateVector(doc)));
		await settle();
		expect(
			container.querySelector(".visual-fold-summary")?.textContent,
		).toContain("5 lines hidden");
	});

	it("says that a collapsed section with no content is empty, and names the internal part it hides", async () => {
		const { container } = await mount(
			"## Empty\n\n## Welcome\n\n### Plan {internal}\n\nText",
		);
		await settle();
		toggleOf(container, "Empty").click();
		toggleOf(container, "Welcome").click();
		await settle();
		const [empty, welcome] = Array.from(
			container.querySelectorAll<HTMLElement>(".visual-fold-summary"),
		);
		expect(empty?.textContent).toContain("Empty section");
		expect(welcome?.querySelector(".visual-chip-internal")?.textContent).toBe(
			m.visual_editor_internal_chip(),
		);
	});

	it("does not redraw a fold that changes as the editor is unmounted", async () => {
		const { folds, screen } = await mount(TEXT, (ytext) =>
			createFoldStore(ytext, registry),
		);
		await settle();
		folds?.setCollapsed(TEXT.indexOf("## Welcome"), true);
		void screen.unmount();
		await settle();
	});

	it("passes axe in the expanded and the collapsed state", async () => {
		const { container } = await mount();
		await settle();
		await expectNoAxeViolations(container);
		toggleOf(container, "Welcome").click();
		await settle();
		await expectNoAxeViolations(container);
	});
});

/** The toolbar button with this text. */
function toolButton(container: HTMLElement, text: string): HTMLButtonElement {
	const found = Array.from(
		container.querySelectorAll<HTMLButtonElement>(".visual-tool"),
	).find((button) => button.textContent?.trim().startsWith(text));
	if (found === undefined) throw new Error(`no tool ${text}`);
	return found;
}
