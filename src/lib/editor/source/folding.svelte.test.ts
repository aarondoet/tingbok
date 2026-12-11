import * as Y from "@y/y";
import { Awareness } from "@y/protocols/awareness";
import { afterEach, describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolations } from "../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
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
async function mount(withFolds?: (ytext: Y.Node) => FoldStore) {
	const doc = new Y.Doc();
	const ytext = doc.get("source") as Y.Node;
	ytext.insert(0, TEXT);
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
	return { ytext, folds, container: screen.container as HTMLElement };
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
