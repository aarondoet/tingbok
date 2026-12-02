import { createRawSnippet } from "svelte";
import { describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { forEachPointer } from "../../../../tests/helpers/pointer.ts";
import Example from "./Field.example.svelte";
import Field from "./Field.svelte";
import FieldHarness from "../../../../tests/fixtures/ui/FieldHarness.svelte";

useLocale("en");

const describedBy = (element: Element) =>
	(element.getAttribute("aria-describedby") ?? "")
		.split(" ")
		.map((id) => document.getElementById(id)?.textContent?.trim());

describe("Field", () => {
	it("labels its control, with the required mark, and describes it by the hint", async () => {
		const screen = await render(Example);
		const title = screen.getByRole("textbox", { name: "Title (required)" });
		await expect.element(title).toBeRequired();
		await expect.element(title).not.toHaveAttribute("aria-invalid");
		expect(describedBy(title.element())).toEqual([
			"Shown in the protocol list.",
		]);
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("marks the control invalid and describes it by every error", async () => {
		const screen = await render(Example);
		const email = screen.getByRole("textbox", { name: "Email" });
		await expect.element(email).toHaveAttribute("aria-invalid", "true");
		expect(describedBy(email.element())).toEqual([
			"Enter a valid email address.",
		]);
		const type = screen.getByRole("combobox", { name: "Meeting type" });
		expect(describedBy(type.element())).toEqual([
			"Choose a type.You may not use it.",
		]);
		await expect
			.element(screen.getByRole("textbox", { name: "Notes" }))
			.toHaveAccessibleDescription("Markdown is allowed.");
	});

	it("keeps the control's own description and id", async () => {
		const screen = await render(FieldHarness, { error: "Too short." });
		const input = screen.getByRole("textbox", { name: "Name" });
		await expect.element(input).toHaveAttribute("id", "own-id");
		expect(describedBy(input.element())).toEqual(["Too short.", "Extra"]);
	});

	it("describes a group by its hint and labels it with its legend", async () => {
		const screen = await render(Field, {
			label: "Choices",
			group: true,
			hint: "Pick any.",
			children: createRawSnippet(() => ({
				render: () => "<input type='checkbox' aria-label='One'>",
			})),
		});
		const group = screen.getByRole("group", { name: "Choices" });
		await expect.element(group).toHaveAccessibleDescription("Pick any.");
		await expect
			.element(screen.getByRole("checkbox"))
			.not.toHaveAttribute("id");
	});
});

describe("Input, Textarea, Select", () => {
	it("bind their values and are typed into with the keyboard", async () => {
		const screen = await render(FieldHarness, {});
		await userEvent.type(screen.getByRole("textbox", { name: "Name" }), "Ada");
		await userEvent.type(screen.getByRole("textbox", { name: "Notes" }), "Hi");
		await userEvent.selectOptions(
			screen.getByRole("combobox", { name: "Kind" }),
			"b",
		);
		await expect
			.element(screen.getByTestId("values"))
			.toHaveTextContent("Ada|Hi|b");
	});

	it("are compact with a mouse and 44 px with touch, and show focus", async () => {
		const screen = await render(Example);
		const controls = [
			screen.getByRole("textbox", { name: "Title (required)" }).element(),
			screen.getByRole("textbox", { name: "Notes" }).element(),
			screen.getByRole("combobox", { name: "Meeting type" }).element(),
		];
		await forEachPointer(async (mode) => {
			for (const control of controls) {
				const { height } = control.getBoundingClientRect();
				expect(height).toBeGreaterThanOrEqual(mode === "coarse" ? 44 : 24);
			}
			if (mode === "fine")
				expect(controls[0]!.getBoundingClientRect().height).toBeLessThan(44);
		});
		await userEvent.tab();
		expect(document.activeElement).toBe(controls[0]);
		expect(getComputedStyle(controls[0]!).outlineStyle).toBe("solid");
	});
});
