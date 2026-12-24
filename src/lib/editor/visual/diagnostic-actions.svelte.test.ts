import * as Y from "@y/y";
import { Awareness } from "@y/protocols/awareness";
import { describe, expect, it, vi } from "vitest";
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
import VisualEditor from "./VisualEditor.svelte";

useLocale("en");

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

async function open(readOnly = false, text = TEXT, with_ = { registry, lint }) {
	const doc = new Y.Doc();
	const ytext = doc.get("source");
	ytext.insert(0, text);
	const awareness = new Awareness(doc);
	const undoManager = createSessionUndo(ytext, {});
	const screen = await render(VisualEditor, {
		ytext,
		awareness,
		registry: with_.registry,
		user: { name: "Ada", color: "#2563eb" },
		locale: "en",
		timeZone: "UTC",
		lint: with_.lint,
		undoManager,
		readOnly,
	});
	return { screen, ytext, undoManager };
}

describe("the diagnostic markers of the visual editor", () => {
	it("names an info marker by its visible text, which has no icon letter in it", async () => {
		const todoRegistry = createSyntaxRegistry([
			{
				pluginId: "builtin:todos",
				contribution: {
					lang: "todo",
					bare: "markdown",
					body: "markdown",
					schema: v.object({ remind: v.optional(v.string()) }),
					identity: {
						namespace: "T",
						taskLines: true,
						assign: async () => undefined,
					},
				},
			},
		]);
		const { screen } = await open(
			false,
			`${HEAD}## Item\n\n- [ ] Call {remind=+10h}\n`,
			{ registry: todoRegistry, lint: { ...lint, registry: todoRegistry } },
		);
		const marker = screen.getByRole("button", {
			name: /^Info: .*Show details/,
		});
		await expect.element(marker).toBeVisible();
		expect(marker.element().textContent).toBe("Info");
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("marks the line, opens the message first with its actions, and ignores it in one undo step", async () => {
		const { screen, ytext, undoManager } = await open();
		const marker = screen.getByRole("button", {
			name: /Warning: .*Show details/,
		});
		await expect.element(marker).toBeVisible();
		expect(marker.element().textContent).toContain("Warning");
		await forEachPointer(async (mode) => {
			const { height } = marker.element().getBoundingClientRect();
			expect(height).toBeGreaterThanOrEqual(mode === "coarse" ? 44 : 24);
		});
		await marker.click();
		const dialog = screen.getByRole("dialog", { name: "Problem details" });
		await expect.element(dialog).toBeVisible();
		await expect
			.element(dialog.getByText("Rule: core/image-alt"))
			.not.toBeVisible();
		await expectNoAxeViolationsInBothThemes(screen.container);
		await dialog.getByRole("button", { name: /^Ignore this instance/ }).click();
		expect(ytext.toString()).toBe(
			`${HEAD}## Item\n\n![](a.png) <!-- lint-ignore core/image-alt -->\n`,
		);
		// The marker is now the "Ignored" chip, and has the focus.
		const chip = screen.getByRole("button", {
			name: /^Ignored: .*Show details/,
		});
		expect(chip.element().textContent).toContain("Ignored");
		await expect
			.poll(() => document.activeElement === chip.element())
			.toBe(true);
		undoManager.undo();
		expect(ytext.toString()).toBe(TEXT);
	});

	it("opens the chip's popover with the reason and removes the ignore", async () => {
		const text = `${HEAD}## Item\n\n![](a.png) <!-- lint-ignore core/image-alt reason="logo" -->\n`;
		const { screen, ytext } = await open(false, text);
		await screen.getByRole("button", { name: /^Ignored: / }).click();
		const dialog = screen.getByRole("dialog");
		await expect.element(dialog.getByText("Ignored: logo")).toBeVisible();
		await dialog.getByRole("button", { name: /^Remove ignore/ }).click();
		expect(ytext.toString()).toBe(TEXT);
	});

	it("traps the focus, closes with Escape and returns the focus to the marker", async () => {
		const { screen } = await open();
		const marker = screen.getByRole("button", { name: /Show details/ });
		await marker.click();
		const dialog = screen.getByRole("dialog");
		await expect
			.poll(() => dialog.element().contains(document.activeElement))
			.toBe(true);
		for (let at = 0; at < 12; at++) {
			await userEvent.tab();
			expect(dialog.element().contains(document.activeElement)).toBe(true);
		}
		await userEvent.keyboard("{Escape}");
		expect(screen.getByRole("dialog").elements()).toEqual([]);
		await expect
			.poll(() => document.activeElement === marker.element())
			.toBe(true);
	});

	it.each(["{Enter}", " "])(
		"opens with the key %j on the marker",
		async (key) => {
			const { screen } = await open();
			const marker = screen.getByRole("button", { name: /Show details/ });
			await expect.element(marker).toBeVisible();
			(marker.element() as HTMLElement).focus();
			await userEvent.keyboard(key);
			const dialog = screen.getByRole("dialog");
			await expect
				.poll(() => dialog.element().contains(document.activeElement))
				.toBe(true);
		},
	);

	it("goes to the text and closes the popover", async () => {
		const { screen } = await open();
		await screen.getByRole("button", { name: /Show details/ }).click();
		await screen.getByRole("button", { name: /^Go to text/ }).click();
		expect(screen.getByRole("dialog").elements()).toEqual([]);
		expect(document.activeElement?.closest(".ProseMirror") !== null).toBe(true);
	});

	it("offers no ignore action to a reader, only Go to text", async () => {
		const { screen } = await open(true);
		await screen.getByRole("button", { name: /Show details/ }).click();
		expect(
			screen.getByRole("button", { name: /^(Ignore|Remove)/ }).elements(),
		).toEqual([]);
		await expect
			.element(screen.getByRole("button", { name: /^Go to text/ }))
			.toBeVisible();
	});

	it("tells the user when the text changed under the action", async () => {
		const { screen, ytext } = await open();
		await screen.getByRole("button", { name: /Show details/ }).click();
		const ignore = screen.getByRole("button", {
			name: /^Ignore this instance/,
		});
		await expect.element(ignore).toBeVisible();
		// At once after the change: the next lint, 300 ms later, closes the popover.
		ytext.delete(ytext.toString().indexOf("![]"), 10);
		(ignore.element() as HTMLElement).click();
		await expect
			.element(
				screen.getByText(
					"The text has changed and the action could not be applied.",
				),
			)
			.toBeInTheDocument();
	});

	it("keeps the popover on its diagnostic while the text changes, and closes it when the diagnostic goes", async () => {
		const { screen, ytext } = await open();
		await screen.getByRole("button", { name: /Show details/ }).click();
		const dialog = screen.getByRole("dialog");
		await expect.element(dialog).toBeVisible();
		ytext.insert(ytext.length, "\nmore text\n");
		await new Promise((resolve) => setTimeout(resolve, 500));
		await expect.element(dialog).toBeVisible();
		ytext.delete(ytext.toString().indexOf("![]"), 11);
		await expect
			.poll(() => screen.getByRole("dialog").elements().length)
			.toBe(0);
	});

	it("wraps Shift+Tab from the first control to the last", async () => {
		const { screen } = await open();
		await screen.getByRole("button", { name: /Show details/ }).click();
		const dialog = screen.getByRole("dialog");
		await expect
			.poll(() =>
				document.activeElement?.classList.contains("diagnostic-entry"),
			)
			.toBe(true);
		await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
		expect(document.activeElement?.textContent).toBe("Close");
		expect(dialog.element().contains(document.activeElement)).toBe(true);
	});

	it("shows the levels with their own text, also where the text has no block to put a marker in", async () => {
		const { screen } = await open(
			false,
			"# No date\n\nword <!-- lint-ignore core/image-alt -->\n",
		);
		await expect
			.element(screen.getByRole("button", { name: /^Must be fixed:/ }))
			.toBeVisible();
		await expect
			.element(screen.getByRole("button", { name: /^Info:/ }))
			.toBeVisible();
		const broken = await open(false, "---\ndate: [\n---\n\nx\n");
		await expect
			.element(broken.screen.getByRole("button", { name: /^Error:/ }))
			.toBeVisible();
	});

	it("moves the focus to the next marker, or the text, when the diagnostic is gone after the action", async () => {
		const two = `${HEAD}## Item\n\n![](a.png)\n\n![](a.png "two") second\n`;
		const { screen, ytext } = await open(false, two);
		let step = 0;
		ytext.observe(() => {
			if (step === 0 && ytext.toString().includes("lint-ignore")) {
				step = 1;
				ytext.delete(ytext.toString().indexOf("![](a.png)"), 12);
			}
		});
		await screen
			.getByRole("button", { name: /Show details/ })
			.first()
			.click();
		await screen
			.getByRole("dialog")
			.getByRole("button", { name: /^Ignore this instance/ })
			.click();
		await expect
			.poll(() =>
				document.activeElement?.classList.contains("diagnostic-marker"),
			)
			.toBe(true);
		await screen.getByRole("button", { name: /Show details/ }).click();
		ytext.observe(() => {
			if (step === 1 && ytext.toString().split("lint-ignore").length > 2) {
				step = 2;
				ytext.delete(ytext.toString().indexOf("## Item"), ytext.length);
			}
		});
		await screen
			.getByRole("dialog")
			.getByRole("button", { name: /^Ignore this instance/ })
			.click();
		await expect
			.element(screen.getByText(/No problems left\./))
			.toBeInTheDocument();
	});
});

describe("quick fixes in the visual editor", () => {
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

	it("lists the fixes in the popover and applies one as one undo step", async () => {
		const doc = new Y.Doc();
		const ytext = doc.get("source");
		ytext.insert(0, FIXABLE);
		const undoManager = createSessionUndo(ytext, {});
		const screen = await render(VisualEditor, {
			ytext,
			awareness: new Awareness(doc),
			registry: fixRegistry,
			user: { name: "Ada", color: "#2563eb" },
			locale: "en",
			timeZone: "UTC",
			lint: fixLint,
			quickFixes,
			undoManager,
		});
		await screen.getByRole("button", { name: /Show details/ }).click();
		const dialog = screen.getByRole("dialog", { name: "Problem details" });
		await expectNoAxeViolationsInBothThemes(screen.container);
		await dialog
			.getByRole("button", { name: /^Replace with motion: / })
			.click();
		expect(ytext.toString()).toContain("```motion\n");
		await expect
			.element(screen.getByText(/Fixed: Replace with motion/))
			.toBeInTheDocument();
		undoManager.undo();
		expect(ytext.toString()).toBe(FIXABLE);
	});

	it("lints again every minute, so time fixes stay current", async () => {
		vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
		try {
			const doc = new Y.Doc();
			const ytext = doc.get("source");
			ytext.insert(0, FIXABLE);
			const screen = await render(VisualEditor, {
				ytext,
				awareness: new Awareness(doc),
				registry: fixRegistry,
				user: { name: "Ada", color: "#2563eb" },
				locale: "en",
				timeZone: "UTC",
				lint: fixLint,
				quickFixes,
			});
			let linted = 0;
			const original = quickFixes.fixesOf;
			quickFixes.fixesOf = (...args) => {
				linted += 1;
				return original(...args);
			};
			await vi.advanceTimersByTimeAsync(60_000);
			expect(linted).toBeGreaterThan(0);
			quickFixes.fixesOf = original;
			screen.unmount();
		} finally {
			vi.useRealTimers();
		}
	});

	it("offers no fix to a reader who may not edit", async () => {
		const doc = new Y.Doc();
		const ytext = doc.get("source");
		ytext.insert(0, FIXABLE);
		const screen = await render(VisualEditor, {
			ytext,
			awareness: new Awareness(doc),
			registry: fixRegistry,
			user: { name: "Ada", color: "#2563eb" },
			locale: "en",
			timeZone: "UTC",
			lint: fixLint,
			quickFixes,
			readOnly: true,
		});
		await screen.getByRole("button", { name: /Show details/ }).click();
		expect(
			screen.getByRole("button", { name: /^Replace with/ }).elements(),
		).toEqual([]);
	});
});
