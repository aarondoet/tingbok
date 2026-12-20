import * as Y from "@y/y";
import { Awareness } from "@y/protocols/awareness";
import { afterEach, describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import {
	expectNoAxeViolations,
	expectNoAxeViolationsInBothThemes,
} from "../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { forEachPointer } from "../../../../tests/helpers/pointer.ts";
import type { LintOptions } from "#lib/syntax/lint.ts";
import { createSyntaxRegistry } from "#lib/syntax/registry.ts";
import { createFoldStore, type FoldStore } from "../fold.svelte.ts";
import SourceEditor from "./SourceEditor.svelte";

useLocale("en");

// The linter runs 300 ms after the editor starts; the grace period keeps the locale set until it has.
afterEach(() => new Promise((resolve) => setTimeout(resolve, 400)));

const registry = createSyntaxRegistry([]);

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
	"## Decisions",
	"",
	"Decided",
].join("\n");

/** Renders the source editor on a room; the page's fold store is given, or the editor makes its own. */
async function mount(withFolds?: (ytext: Y.Node) => FoldStore, text = TEXT) {
	const doc = new Y.Doc();
	const ytext = doc.get("source") as Y.Node;
	ytext.insert(0, text);
	const awareness = new Awareness(doc);
	const folds = withFolds?.(ytext);
	const screen = await render(SourceEditor, {
		ytext,
		awareness,
		registry,
		lint,
		user: { name: "Ada", color: "#2563eb" },
		folds,
	});
	return { ytext, folds, screen, container: screen.container as HTMLElement };
}

/** Waits for the editor to take the latest state (its redraws are scheduled, the DOM is not synchronous). */
async function settle(): Promise<void> {
	await new Promise((resolve) => setTimeout(resolve, 60));
}

/** The gutter button of the heading whose label names `title`. */
function toggleOf(container: HTMLElement, title: string): HTMLButtonElement {
	const toggle = Array.from(
		container.querySelectorAll<HTMLButtonElement>(".source-fold-toggle"),
	).find((button) => button.getAttribute("aria-label")?.endsWith(title));
	if (toggle === undefined) throw new Error(`no toggle for ${title}`);
	return toggle;
}

/** The text the editor shows (collapsed sections are not in its content). */
function shown(container: HTMLElement): string {
	return container.querySelector(".cm-content")?.textContent ?? "";
}

describe("the source editor's folds", () => {
	it("gives each foldable heading a gutter button with its state", async () => {
		const { container } = await mount();
		await settle();
		expect(toggleOf(container, "Welcome").getAttribute("aria-expanded")).toBe(
			"true",
		);
		expect(toggleOf(container, "Details").getAttribute("aria-expanded")).toBe(
			"true",
		);
		expect(toggleOf(container, "Decisions").getAttribute("aria-expanded")).toBe(
			"true",
		);
		expect(shown(container)).toContain("Hello there");
	});

	it("shows the caret, the gutter and the summary in the colours of the theme", async () => {
		const { container } = await mount();
		await settle();
		toggleOf(container, "Welcome").click();
		await settle();
		const root = document.documentElement;
		try {
			for (const theme of ["light", "dark"]) {
				root.dataset.theme = theme;
				const style = (selector: string) =>
					getComputedStyle(container.querySelector(selector)!);
				const { color, backgroundColor } = style(".cm-editor");
				expect(style(".cm-content").caretColor).toBe(color);
				expect(style(".cm-gutters").backgroundColor).toBe(backgroundColor);
			}
		} finally {
			delete root.dataset.theme;
		}
		await expectNoAxeViolationsInBothThemes(container);
		const second = container.querySelector(
			".visual-fold-part + .visual-fold-part",
		)!;
		expect(getComputedStyle(second, "::before").content).toContain("·");
	});

	it("sizes the toggles for each pointer", async () => {
		const { container } = await mount();
		await settle();
		const toggle = toggleOf(container, "Welcome");
		await forEachPointer(async (mode) => {
			const { width, height } = toggle.getBoundingClientRect();
			const min = mode === "coarse" ? 44 : 24;
			expect(width).toBeGreaterThanOrEqual(min);
			expect(height).toBeGreaterThanOrEqual(min);
		});
	});

	it("collapses a section with its summary, and leaves the text alone", async () => {
		const { container, ytext } = await mount();
		await settle();
		const before = ytext.toString();
		toggleOf(container, "Welcome").click();
		await settle();
		expect(toggleOf(container, "Welcome").getAttribute("aria-expanded")).toBe(
			"false",
		);
		expect(toggleOf(container, "Welcome").getAttribute("aria-label")).toBe(
			"Expand agenda item: Welcome",
		);
		expect(shown(container)).not.toContain("Hello there");
		expect(shown(container)).not.toContain("Some detail");
		const summary = container.querySelector(".visual-fold-summary");
		expect(summary?.textContent).toContain("1 subheading hidden");
		expect(summary?.textContent).toContain("2 lines hidden");
		expect(ytext.toString()).toBe(before);
		toggleOf(container, "Welcome").click();
		await settle();
		expect(shown(container)).toContain("Hello there");
	});

	it("names a subheading's toggle as a subheading, collapsed or not", async () => {
		const { container } = await mount();
		await settle();
		toggleOf(container, "Details").click();
		await settle();
		expect(toggleOf(container, "Details").getAttribute("aria-label")).toBe(
			"Expand subheading: Details",
		);
		toggleOf(container, "Details").click();
		await settle();
		expect(toggleOf(container, "Details").getAttribute("aria-label")).toBe(
			"Collapse subheading: Details",
		);
	});

	it("collapses an empty section: its summary shows, and nothing is hidden", async () => {
		const { container } = await mount(
			undefined,
			"## Empty\n\n## Welcome\n\nHi",
		);
		await settle();
		toggleOf(container, "Empty").click();
		await settle();
		expect(
			container.querySelector(".visual-fold-summary")?.textContent,
		).toContain("Empty section");
		expect(shown(container)).toContain("Hi");
	});

	it("does not redraw a fold that changes as the editor is unmounted", async () => {
		const { folds, screen } = await mount((ytext) =>
			createFoldStore(ytext, registry),
		);
		await settle();
		folds?.setCollapsed(TEXT.indexOf("## Welcome"), true);
		void screen.unmount();
		await settle();
	});

	it("keeps the summary of a collapsed section up to date as the text changes", async () => {
		const { container, ytext } = await mount();
		await settle();
		toggleOf(container, "Welcome").click();
		await settle();
		ytext.insert(ytext.toString().length, "\n\nAppended");
		await settle();
		expect(shown(container)).toContain("Appended");
		expect(
			container.querySelector(".visual-fold-summary")?.textContent,
		).toContain("2 lines hidden");
		const end = ytext.toString().indexOf("Hello there") + "Hello there".length;
		ytext.insert(end, "\n\nMore");
		await settle();
		expect(
			container.querySelector(".visual-fold-summary")?.textContent,
		).toContain("3 lines hidden");
	});

	it("collapses and expands every heading with the shortcut, by the physical key", async () => {
		const { container } = await mount();
		await settle();
		const content = container.querySelector<HTMLElement>(
			".cm-content",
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
		expect(shown(container)).not.toContain("Decided");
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
		expect(shown(container)).toContain("Decided");
	});

	it("shows a collapse made through the page's store, as another pane makes it", async () => {
		const { container, folds } = await mount((ytext) =>
			createFoldStore(ytext, registry),
		);
		await settle();
		folds?.setCollapsed(TEXT.indexOf("## Decisions"), true);
		await settle();
		expect(toggleOf(container, "Decisions").getAttribute("aria-expanded")).toBe(
			"false",
		);
		expect(shown(container)).not.toContain("Decided");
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
