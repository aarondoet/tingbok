import { createRawSnippet } from "svelte";
import { describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { forEachPointer } from "../../../../tests/helpers/pointer.ts";
import Checkbox from "./Checkbox.svelte";
import Example from "./Choice.example.svelte";
import Radio from "./Radio.svelte";
import Toggle from "./Toggle.svelte";

useLocale("en");

const text = (value: string) =>
	createRawSnippet(() => ({ render: () => `<span>${value}</span>` }));

describe("Checkbox, Radio, Toggle", () => {
	it("render named controls in labelled groups, accessible in both themes", async () => {
		const screen = await render(Example);
		const notify = screen.getByRole("group", { name: "Notify" });
		await expect
			.element(notify)
			.toHaveAccessibleDescription("Who gets an email.");
		await expect
			.element(screen.getByRole("checkbox", { name: "The chair" }))
			.toBeChecked();
		const everyone = screen.getByRole("checkbox", { name: "Everyone" });
		expect((everyone.element() as HTMLInputElement).indeterminate).toBe(true);
		await expect
			.element(screen.getByRole("checkbox", { name: "Nobody" }))
			.toBeDisabled();
		await expect
			.element(screen.getByRole("group", { name: "Status" }))
			.toHaveAccessibleDescription("Choose a status.");
		await expect
			.element(screen.getByRole("radio", { name: "Open" }))
			.toBeChecked();
		await expect
			.element(screen.getByRole("switch", { name: "Public" }))
			.not.toBeChecked();
		await expect
			.element(screen.getByRole("switch", { name: "Locked" }))
			.toBeChecked();
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("are operated with the keyboard", async () => {
		const screen = await render(Example);
		await userEvent.tab();
		expect(document.activeElement).toBe(
			screen.getByRole("checkbox", { name: "The chair" }).element(),
		);
		await userEvent.keyboard(" ");
		await expect
			.element(screen.getByRole("checkbox", { name: "The chair" }))
			.not.toBeChecked();
		screen.getByRole("radio", { name: "Open" }).element().focus();
		await userEvent.keyboard("{ArrowDown}");
		await expect
			.element(screen.getByRole("radio", { name: "Done" }))
			.toBeChecked();
		await userEvent.keyboard("{ArrowUp}");
		await expect
			.element(screen.getByRole("radio", { name: "Open" }))
			.toBeChecked();
		const toggle = screen.getByRole("switch", { name: "Public" });
		toggle.element().focus();
		expect(getComputedStyle(toggle.element()).outlineStyle).toBe("solid");
		await userEvent.keyboard(" ");
		await expect.element(toggle).toBeChecked();
	});

	it("toggle by a click on the label, the target growing for touch", async () => {
		const screen = await render(Example);
		await screen.getByText("Public").click();
		await expect
			.element(screen.getByRole("switch", { name: "Public" }))
			.toBeChecked();
		const labels = ["The chair", "Open", "Public"].map((name) =>
			screen.getByText(name).element().closest("label")!,
		);
		await forEachPointer(async (mode) => {
			for (const label of labels) {
				const { height } = label.getBoundingClientRect();
				expect(height).toBeGreaterThanOrEqual(mode === "coarse" ? 44 : 24);
			}
		});
	});

	it("bind their state and merge classes", async () => {
		const checkbox = await render(Checkbox, {
			class: "mt-1",
			children: text("Agree"),
		});
		const box = checkbox.getByRole("checkbox", { name: "Agree" });
		await box.click();
		await expect.element(box).toBeChecked();
		expect(box.element().closest("label")!.className).toContain("mt-1");
		checkbox.unmount();
		const radio = await render(Radio, {
			value: "x",
			name: "r",
			class: "mt-1",
			children: text("X"),
		});
		await radio.getByRole("radio", { name: "X" }).click();
		await expect.element(radio.getByRole("radio", { name: "X" })).toBeChecked();
		radio.unmount();
		const toggle = await render(Toggle, {
			class: "mt-1",
			children: text("On"),
		});
		await toggle.getByRole("switch").click();
		await expect.element(toggle.getByRole("switch")).toBeChecked();
	});
});
