import { describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { forEachPointer } from "../../../../tests/helpers/pointer.ts";
import DiagnosticEntry from "./DiagnosticEntry.svelte";
import type { IgnoreAvailability } from "./ignore.ts";

useLocale("en");

const MESSAGE = "Image without alt text";

const open: IgnoreAvailability = {
	instance: true,
	agendaItem: true,
	block: false,
	remove: false,
	reasonRequired: false,
};

function props(extra: Record<string, unknown> = {}) {
	return {
		diagnostic: { ruleId: "core/image-alt", level: "warn" as const },
		message: MESSAGE,
		availability: open,
		canEdit: true,
		onAction: vi.fn(),
		onGoTo: vi.fn(),
		...extra,
	};
}

describe("DiagnosticEntry", () => {
	it("shows the message first with its level as text, the rule only under Details", async () => {
		const screen = await render(DiagnosticEntry, props());
		const entry = screen.container.querySelector(".diagnostic-entry");
		expect(entry?.textContent?.trim().startsWith("▲ Warning: Image")).toBe(
			true,
		);
		const details = screen.container.querySelector("details");
		expect(details?.open).toBe(false);
		expect(details?.textContent).toContain("Rule: core/image-alt");
		await screen.getByText("Details").click();
		await expect
			.element(screen.getByText("Rule: core/image-alt"))
			.toBeVisible();
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("offers the actions with the message in their names, in both pointer modes", async () => {
		const onAction = vi.fn();
		const onGoTo = vi.fn();
		const screen = await render(DiagnosticEntry, props({ onAction, onGoTo }));
		await forEachPointer(async (mode) => {
			for (const name of [
				`Ignore this instance: ${MESSAGE}`,
				`Ignore in this agenda item: ${MESSAGE}`,
				`Go to text: ${MESSAGE}`,
			]) {
				const button = screen.getByRole("button", { name });
				await expect.element(button).toBeVisible();
				const { height } = button.element().getBoundingClientRect();
				expect(height).toBeGreaterThanOrEqual(mode === "coarse" ? 44 : 24);
			}
		});
		await screen.getByRole("button", { name: /^Ignore this instance/ }).click();
		expect(onAction).toHaveBeenLastCalledWith("instance", "");
		await screen
			.getByRole("button", { name: /^Ignore in this agenda/ })
			.click();
		expect(onAction).toHaveBeenLastCalledWith("agenda-item", "");
		await screen.getByRole("button", { name: /^Go to text/ }).click();
		expect(onGoTo).toHaveBeenCalledTimes(1);
	});

	it("is operable from the keyboard", async () => {
		const onAction = vi.fn();
		const screen = await render(DiagnosticEntry, props({ onAction }));
		await userEvent.tab();
		await expect
			.element(screen.getByRole("button", { name: /^Ignore this instance/ }))
			.toHaveFocus();
		await userEvent.keyboard("{Enter}");
		expect(onAction).toHaveBeenCalledWith("instance", "");
	});

	it("asks an error for a reason first, with a counter, and then allows publishing", async () => {
		const onAction = vi.fn();
		const screen = await render(
			DiagnosticEntry,
			props({
				diagnostic: { ruleId: "core/body-not-allowed", level: "error" },
				availability: { ...open, reasonRequired: true },
				onAction,
			}),
		);
		const button = screen.getByRole("button", {
			name: `Ignore and allow publishing: ${MESSAGE}`,
		});
		await expect
			.element(button)
			.toHaveTextContent("Ignore and allow publishing");
		await expect.element(screen.getByText("0 of 200 characters")).toBeVisible();
		await button.click();
		// Without a reason the focus moves to the field.
		await expect
			.element(screen.getByRole("textbox", { name: /Reason for ignoring/ }))
			.toHaveFocus();
		await userEvent.keyboard("legacy section");
		await expect
			.element(screen.getByText("14 of 200 characters"))
			.toBeVisible();
		await button.click();
		expect(onAction).toHaveBeenLastCalledWith("instance", "legacy section");
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("says that a critical diagnostic cannot be ignored and links the rule", async () => {
		const screen = await render(
			DiagnosticEntry,
			props({
				diagnostic: { ruleId: "core/external-image", level: "critical" },
				availability: { ...open, instance: false, agendaItem: false },
			}),
		);
		await expect
			.element(
				screen.getByText(
					"This must be fixed before publishing. It cannot be ignored.",
				),
			)
			.toBeVisible();
		await expect
			.element(screen.getByText("Must be fixed", { exact: false }).first())
			.toBeVisible();
		expect(screen.getByRole("button", { name: /^Ignore/ }).elements()).toEqual(
			[],
		);
		const link = screen.getByRole("link", { name: /Read about this rule/ });
		expect(link.element().getAttribute("href")).toBe(
			"/docs/diagnostics#core-external-image",
		);
		await expect
			.element(screen.getByRole("button", { name: /^Go to text/ }))
			.toBeVisible();
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("shows a suppressed diagnostic dimmed with its reason and offers to remove the ignore", async () => {
		const onAction = vi.fn();
		const screen = await render(
			DiagnosticEntry,
			props({
				diagnostic: {
					ruleId: "core/image-alt",
					level: "warn",
					suppression: { scope: "instance", reason: "decorative" },
				},
				availability: {
					...open,
					instance: false,
					agendaItem: false,
					remove: true,
				},
				onAction,
			}),
		);
		await expect.element(screen.getByText("Ignored: decorative")).toBeVisible();
		expect(
			screen.container.querySelector("[data-suppressed='true']"),
		).not.toBeNull();
		await screen.getByRole("button", { name: /^Remove ignore/ }).click();
		expect(onAction).toHaveBeenCalledWith("remove", undefined);
		await screen.rerender(
			props({
				diagnostic: {
					ruleId: "core/image-alt",
					level: "warn",
					suppression: { scope: "instance" },
				},
			}),
		);
		await expect
			.element(screen.getByText("Ignored", { exact: true }))
			.toBeVisible();
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("writes an info with its own glyph, and marks a reason that is too long", async () => {
		const screen = await render(
			DiagnosticEntry,
			props({
				diagnostic: { ruleId: "core/unused-suppression", level: "info" },
				availability: { ...open, reasonRequired: true },
			}),
		);
		expect(screen.container.textContent).toContain("ⓘ Info");
		await screen
			.getByRole("textbox", { name: /Reason for ignoring/ })
			.fill("x".repeat(201));
		await expect
			.element(screen.getByRole("textbox", { name: /Reason for ignoring/ }))
			.toHaveAttribute("aria-invalid", "true");
		await expect
			.element(screen.getByText("201 of 200 characters"))
			.toBeVisible();
	});

	it("shows no actions but Go to text to someone who may not edit", async () => {
		const screen = await render(DiagnosticEntry, props({ canEdit: false }));
		expect(
			screen.getByRole("button", { name: /^(Ignore|Remove)/ }).elements(),
		).toEqual([]);
		await expect
			.element(screen.getByRole("button", { name: /^Go to text/ }))
			.toBeVisible();
	});

	it("offers Ignore in this block in a raw body", async () => {
		const onAction = vi.fn();
		const screen = await render(
			DiagnosticEntry,
			props({
				availability: {
					...open,
					instance: false,
					agendaItem: false,
					block: true,
				},
				onAction,
			}),
		);
		await screen.getByRole("button", { name: /^Ignore in this block/ }).click();
		expect(onAction).toHaveBeenCalledWith("block", "");
	});

	it("lists the quick fixes first, with the message in their names, in both pointer modes", async () => {
		const onFix = vi.fn();
		const screen = await render(
			DiagnosticEntry,
			props({
				onFix,
				fixes: [
					{ id: "a", label: "Replace with anna" },
					{ id: "b", label: "Replace with anja" },
				],
			}),
		);
		const buttons = screen.container.querySelectorAll("button");
		expect(buttons[0]?.textContent?.trim()).toBe("Replace with anna");
		await forEachPointer(async (mode) => {
			const fix = screen.getByRole("button", {
				name: `Replace with anna: ${MESSAGE}`,
			});
			const { height } = fix.element().getBoundingClientRect();
			expect(height).toBeGreaterThanOrEqual(mode === "coarse" ? 44 : 24);
		});
		await expectNoAxeViolationsInBothThemes(screen.container);
		await screen
			.getByRole("button", { name: `Replace with anja: ${MESSAGE}` })
			.click();
		expect(onFix).toHaveBeenCalledWith("b");
	});

	it("offers no quick fixes to a reader who may not edit", async () => {
		const screen = await render(
			DiagnosticEntry,
			props({
				canEdit: false,
				fixes: [{ id: "a", label: "Replace with anna" }],
			}),
		);
		expect(screen.container.textContent).not.toContain("Replace with anna");
	});

	it("offers quick fixes for critical and suppressed diagnostics too", async () => {
		const screen = await render(
			DiagnosticEntry,
			props({
				diagnostic: {
					ruleId: "core/nesting",
					level: "critical" as const,
					suppression: { reason: "", ruleId: "core/nesting" },
				},
				fixes: [{ id: "a", label: "Move after the internal part" }],
			}),
		);
		await expect
			.element(
				screen.getByRole("button", {
					name: `Move after the internal part: ${MESSAGE}`,
				}),
			)
			.toBeVisible();
	});
});
