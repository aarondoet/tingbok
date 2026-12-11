import * as Y from "@y/y";
import { Awareness } from "@y/protocols/awareness";
import { afterEach, describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { forEachPointer } from "../../../../tests/helpers/pointer.ts";
import type { LintOptions } from "#lib/syntax/lint.ts";
import { createSyntaxRegistry } from "#lib/syntax/registry.ts";
import { createSessionUndo } from "../undo.ts";
import SourceEditor from "./SourceEditor.svelte";

useLocale("en");

// The linter reports 300 ms after a change; let it finish while the locale is still set.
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
		attachments: [{ name: "a.png", access: "public", mime: "image/png" }],
	},
};

const HEAD = "---\ndate: 2026-01-01\n---\n\n";
const TEXT = `${HEAD}## Item\n\n![](a.png)\n`;
const MESSAGE = "alternative text";

function room(text: string) {
	const doc = new Y.Doc();
	const ytext = doc.get("source");
	ytext.insert(0, text);
	const awareness = new Awareness(doc);
	const undoManager = createSessionUndo(ytext, {});
	return { ytext, awareness, undoManager };
}

async function open(readOnly = false, text = TEXT) {
	const { ytext, awareness, undoManager } = room(text);
	const screen = await render(SourceEditor, {
		ytext,
		awareness,
		registry,
		lint,
		undoManager,
		readOnly,
		user: { name: "Anna", color: "#2563eb" },
	});
	await screen.getByRole("button", { name: /Problems \(\d+\)/ }).click();
	return { screen, ytext, undoManager };
}

describe("the diagnostics' actions in the source editor", () => {
	it("lists a diagnostic with its actions and ignores it as one undo step", async () => {
		const { screen, ytext, undoManager } = await open();
		const button = screen.getByRole("button", {
			name: new RegExp(`^Ignore this instance: .*${MESSAGE}`, "i"),
		});
		await expect.element(button).toBeVisible();
		await forEachPointer(async (mode) => {
			const { height } = button.element().getBoundingClientRect();
			expect(height).toBeGreaterThanOrEqual(mode === "coarse" ? 44 : 24);
		});
		await expectNoAxeViolationsInBothThemes(screen.container);
		await button.click();
		expect(ytext.toString()).toBe(
			`${HEAD}## Item\n\n![](a.png) <!-- lint-ignore core/image-alt -->\n`,
		);
		// The re-lint shows the diagnostic dimmed, with "Remove ignore"; the focus stays in its entry.
		await expect
			.element(screen.getByText("Ignored", { exact: true }))
			.toBeVisible();
		await expect
			.poll(() =>
				document.activeElement?.classList.contains("diagnostic-entry"),
			)
			.toBe(true);
		undoManager.undo();
		expect(ytext.toString()).toBe(TEXT);
		undoManager.redo();
		await screen.getByRole("button", { name: /^Remove ignore/ }).click();
		expect(ytext.toString()).toBe(TEXT);
	});

	it("ignores in the agenda item with the heading attribute", async () => {
		const { screen, ytext } = await open();
		await screen
			.getByRole("button", { name: /^Ignore in this agenda item/ })
			.click();
		expect(ytext.toString()).toBe(
			`${HEAD}## Item {lint-ignore=core/image-alt}\n\n![](a.png)\n`,
		);
	});

	it("moves to the text with Go to text", async () => {
		const { screen } = await open();
		await screen
			.getByRole("button", { name: /^Go to text/ })
			.first()
			.click();
		const content = screen.container.querySelector(".cm-content");
		expect(document.activeElement).toBe(content);
	});

	it("offers no ignore actions while the editor is read-only", async () => {
		const { screen } = await open(true);
		await expect
			.element(screen.getByRole("button", { name: /^Go to text/ }).first())
			.toBeVisible();
		expect(
			screen.getByRole("button", { name: /^(Ignore|Remove)/ }).elements(),
		).toEqual([]);
	});

	it("announces that the text has changed when the action no longer fits", async () => {
		const { screen, ytext } = await open();
		const button = screen.getByRole("button", {
			name: /^Ignore this instance/,
		});
		await expect.element(button).toBeVisible();
		ytext.delete(ytext.toString().indexOf("![]"), 10);
		await button.click();
		await expect
			.element(
				screen.getByText(
					"The text has changed and the action could not be applied.",
				),
			)
			.toBeInTheDocument();
	});
});
