import * as Y from "@y/y";
import { Awareness } from "@y/protocols/awareness";
import { afterEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { forEachPointer } from "../../../../tests/helpers/pointer.ts";
import type { LintOptions } from "#lib/syntax/lint.ts";
import { createSyntaxRegistry } from "#lib/syntax/registry.ts";
import { createSessionUndo } from "../undo.ts";
import { createQuickFixes } from "../diagnostics/quickfixes.ts";
import { Temporal } from "#lib/time/temporal.ts";
import * as v from "valibot";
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
		// The collaborator's edit arrives as the click does. The next lint, 300 ms later, removes the entry, so
		// an edit before the click would race with it.
		button
			.element()
			.addEventListener(
				"click",
				() => ytext.delete(ytext.toString().indexOf("![]"), 10),
				{ capture: true, once: true },
			);
		await button.click();
		await expect
			.element(
				screen.getByText(
					"The text has changed and the action could not be applied.",
				),
			)
			.toBeInTheDocument();
	});

	it("opens the panel with the keyboard, shows the entries in the gutter tooltip, and closes with Escape", async () => {
		const { ytext, awareness } = room(TEXT);
		const screen = await render(SourceEditor, {
			ytext,
			awareness,
			registry,
			lint,
			user: { name: "Anna", color: "#2563eb" },
		});
		const content = screen.container.querySelector<HTMLElement>(".cm-content");
		await expect
			.poll(() => screen.container.querySelector(".cm-lint-marker") !== null)
			.toBe(true);
		// The gutter marker's tooltip holds the same entry as the panel.
		screen.container
			.querySelector(".cm-lint-marker")
			?.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
		await expect
			.poll(
				() => document.querySelector(".cm-tooltip .diagnostic-entry") !== null,
			)
			.toBe(true);
		content?.focus();
		await userEvent.keyboard("{Control>}{Shift>}M{/Shift}{/Control}");
		const panel = screen.getByRole("region", { name: "Problems" });
		await expect.element(panel).toBeVisible();
		// The lint ran while the panel was closed, and the panel still shows its entries.
		await expect
			.element(panel.getByRole("button", { name: /^Ignore this instance/ }))
			.toBeVisible();
		await expect
			.poll(() => document.activeElement?.className)
			.toContain("source-problems-heading");
		// Other keys stay in the panel; Escape closes it.
		await userEvent.keyboard("{ArrowDown}");
		await expect.element(panel).toBeVisible();
		await userEvent.keyboard("{Escape}");
		expect(screen.getByRole("region", { name: "Problems" }).elements()).toEqual(
			[],
		);
		expect(document.activeElement).toBe(content);
	});

	it("closes the panel with its Close button", async () => {
		const { screen } = await open();
		await screen.getByRole("button", { name: "Close" }).click();
		expect(screen.getByRole("region", { name: "Problems" }).elements()).toEqual(
			[],
		);
	});

	it("moves the focus to the next entry, or the heading, when the entry is gone after the action", async () => {
		const two = `${HEAD}## Item\n\n![](a.png)\n\n![](a.png) second\n`;
		const { ytext, awareness } = room(two);
		const screen = await render(SourceEditor, {
			ytext,
			awareness,
			registry,
			lint,
			user: { name: "Anna", color: "#2563eb" },
		});
		await screen.getByRole("button", { name: /Problems \(\d+\)/ }).click();
		const buttons = screen.getByRole("button", {
			name: /^Ignore this instance/,
		});
		await expect.poll(() => buttons.elements().length).toBe(2);
		// A collaborator removes the first image as the action is written.
		let removed = false;
		ytext.observe(() => {
			if (!removed && ytext.toString().includes("lint-ignore")) {
				removed = true;
				ytext.delete(ytext.toString().indexOf("![](a.png)"), 12);
			}
		});
		await buttons.first().click();
		await expect
			.poll(() =>
				document.activeElement?.classList.contains("diagnostic-entry"),
			)
			.toBe(true);
		// Now the last one goes: no entry is left, so the heading has the focus.
		const last = screen.getByRole("button", { name: /^Ignore this instance/ });
		await expect.poll(() => last.elements().length).toBe(1);
		let again = false;
		ytext.observe(() => {
			if (!again && ytext.toString().split("lint-ignore").length > 2) {
				again = true;
				ytext.delete(ytext.toString().indexOf("## Item"), ytext.length);
			}
		});
		await last.click();
		await expect
			.poll(() => document.activeElement?.className)
			.toContain("source-problems-heading");
	});
});

describe("quick fixes in the source editor", () => {
	const fixRegistry = createSyntaxRegistry([
		{
			pluginId: "test:motions",
			contribution: {
				lang: "motion",
				bare: "yaml",
				body: "markdown",
				schema: v.object({ title: v.optional(v.string()) }),
			},
		},
	]);
	const fixLint: LintOptions = { ...lint, registry: fixRegistry };
	const quickFixes = createQuickFixes({
		registry: fixRegistry,
		lint: fixLint,
		rules: {
			protocol: {
				id: "p",
				date: Temporal.PlainDate.from("2026-01-01"),
				status: "in-progress",
			},
			type: { id: "t", shortName: "T" },
			settings: {},
		},
		now: () => Temporal.Now.instant(),
	});
	const FIXABLE = `${HEAD}## Item\n\n\`\`\`motoin\ntitle: Budget\n\`\`\`\n`;

	async function openFixable(canEdit = true) {
		const { ytext, awareness, undoManager } = room(FIXABLE);
		const screen = await render(SourceEditor, {
			ytext,
			awareness,
			registry: fixRegistry,
			lint: fixLint,
			quickFixes,
			undoManager,
			readOnly: !canEdit,
			user: { name: "Anna", color: "#2563eb" },
		});
		await screen.getByRole("button", { name: /Problems \(\d+\)/ }).click();
		return { screen, ytext, undoManager };
	}

	it("applies a fix as one undo step, announces it and moves the focus on", async () => {
		const { screen, ytext, undoManager } = await openFixable();
		const fix = screen.getByRole("button", { name: /^Replace with motion: / });
		await expect.element(fix).toBeVisible();
		await expectNoAxeViolationsInBothThemes(screen.container);
		await fix.click();
		expect(ytext.toString()).toContain("```motion\n");
		await expect
			.element(screen.getByText("Fixed: Replace with motion"))
			.toBeInTheDocument();
		await expect
			.poll(() =>
				Boolean(
					document.activeElement?.classList.contains("diagnostic-entry") ||
					document.activeElement?.classList.contains("source-problems-heading"),
				),
			)
			.toBe(true);
		undoManager.undo();
		expect(ytext.toString()).toBe(FIXABLE);
	});

	it("lints again every minute, so time fixes stay current", async () => {
		vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
		try {
			const { screen } = await openFixable();
			// The first lint is over, so none is pending when the minute passes.
			await expect
				.element(screen.getByRole("button", { name: /^Replace with motion: / }))
				.toBeVisible();
			let linted = 0;
			const { quickFixes: spy } = { quickFixes };
			const original = spy.fixesOf;
			spy.fixesOf = (...args) => {
				linted += 1;
				return original(...args);
			};
			await vi.advanceTimersByTimeAsync(60_000);
			await expect.poll(() => linted).toBeGreaterThan(0);
			spy.fixesOf = original;
			screen.unmount();
		} finally {
			vi.useRealTimers();
		}
	});

	it("shows and hides the fixes when the edit permission changes", async () => {
		const { screen } = await openFixable();
		const fix = screen.getByRole("button", { name: /^Replace with motion: / });
		await expect.element(fix).toBeVisible();
		await screen.rerender({ readOnly: true });
		await expect.poll(() => fix.elements()).toEqual([]);
		await screen.rerender({ readOnly: false });
		await expect.element(fix).toBeVisible();
	});

	it("keeps the focus in an entry when the list is drawn again", async () => {
		const { screen, ytext } = await openFixable();
		const fixes = screen.getByRole("button", {
			name: /^Replace with motion: /,
		});
		await expect.element(fixes).toBeVisible();
		const focused = fixes.element() as HTMLElement;
		focused.focus();
		// A collaborator adds a problem before it, then removes it again.
		const added = "```motoin\ntitle: Rent\n```\n\n";
		const at = ytext.toString().indexOf("```motoin");
		ytext.insert(at, added);
		await expect.poll(() => fixes.elements().length).toBe(2);
		expect(document.activeElement).toBe(focused);
		ytext.delete(at, added.length);
		await expect.poll(() => fixes.elements().length).toBe(1);
		expect(document.activeElement).toBe(focused);
	});

	it("shows no fixes to a reader without edit permission", async () => {
		const { screen } = await openFixable(false);
		await expect
			.element(screen.getByRole("button", { name: /^Go to text/ }).first())
			.toBeVisible();
		expect(
			screen.getByRole("button", { name: /^Replace with/ }).elements(),
		).toEqual([]);
	});
});
