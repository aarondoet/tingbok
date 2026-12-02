import { describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import Harness from "../../../../tests/fixtures/ui/DatePickerHarness.svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { forEachPointer } from "../../../../tests/helpers/pointer.ts";
import { Temporal } from "../time/index.ts";
import DatePicker from "./DatePicker.svelte";
import Example from "./DatePicker.example.svelte";

const d = (text: string) => Temporal.PlainDate.from(text);

async function harness(props: Record<string, unknown> = {}) {
	const screen = await render(Harness, props);
	const input = screen.getByRole("textbox", { name: "Date" });
	const output = () => screen.container.querySelector("output")!.textContent;
	const form = screen.container.querySelector("form")!;
	const sent = () => new FormData(form).get("date");
	return { screen, input, output, sent };
}

/** Whether the calendar popover is open (a closed one is not in the accessibility tree). */
const isOpen = () => document.querySelector("[popover]:popover-open") !== null;

async function openCalendar(screen: Awaited<ReturnType<typeof render>>) {
	await screen.getByRole("button", { name: "Choose date" }).click();
	// The calendar focuses its day once the popover's toggle event has run.
	await expect
		.poll(() => document.activeElement?.hasAttribute("data-date"))
		.toBe(true);
	return screen.getByRole("dialog", { name: "Choose date" });
}

describe("DatePicker in English", () => {
	useLocale("en");

	it("shows the value in the locale's numeric form and sends it as ISO, accessible in both themes", async () => {
		const screen = await render(Example);
		const input = screen.getByRole("textbox", { name: "Meeting date" });
		await expect.element(input).toHaveValue("12/24/2026");
		expect(input.element().getAttribute("name")).toBeNull();
		const hidden = screen.container.querySelector<HTMLInputElement>(
			'input[type="hidden"][name="date"]',
		)!;
		expect(hidden.value).toBe("2026-12-24");
		await expectNoAxeViolationsInBothThemes(screen.container);
		await input.fill("12/31/2026");
		await userEvent.keyboard("{Tab}");
		expect(hidden.value).toBe("2026-12-31");
	});

	it("reads typed dates in the locale's order and in ISO", async () => {
		const { input, output, sent } = await harness();
		await input.fill("3/29/2026");
		await userEvent.keyboard("{Tab}");
		expect(output()).toBe("2026-03-29");
		await expect.element(input).toHaveValue("03/29/2026");
		expect(sent()).toBe("2026-03-29");
		await input.fill("2026-10-25");
		await userEvent.keyboard("{Enter}");
		await userEvent.keyboard("{Tab}");
		expect(output()).toBe("2026-10-25");
		await input.fill("");
		await userEvent.keyboard("{Tab}");
		expect(output()).toBe("none");
		expect(sent()).toBe("");
	});

	it("explains a date it cannot read and blocks the form", async () => {
		const { screen, input, output } = await harness({
			value: d("2026-01-01"),
		});
		await input.fill("13/45/2026");
		await userEvent.keyboard("{Tab}");
		expect(output()).toBe("none");
		await expect.element(input).toHaveValue("13/45/2026");
		await expect.element(input).toHaveAttribute("aria-invalid", "true");
		await expect
			.element(input)
			.toHaveAccessibleDescription("Enter a date like 11/22/2033.");
		expect((input.element() as HTMLInputElement).validity.valid).toBe(false);
		expect(screen.container.querySelector("form")!.checkValidity()).toBe(false);
		await input.fill("1/2/2026");
		await userEvent.keyboard("{Tab}");
		await expect.element(input).not.toHaveAttribute("aria-invalid");
		expect((input.element() as HTMLInputElement).validity.valid).toBe(true);
	});

	it("rejects dates outside min and max", async () => {
		const { input, output } = await harness({
			min: d("2026-12-01"),
			max: d("2026-12-31"),
		});
		await input.fill("11/30/2026");
		await userEvent.keyboard("{Tab}");
		await expect
			.element(input)
			.toHaveAccessibleDescription("Choose Dec 1, 2026 or later.");
		expect(output()).toBe("none");
		await input.fill("1/1/2027");
		await userEvent.keyboard("{Tab}");
		await expect
			.element(input)
			.toHaveAccessibleDescription("Choose Dec 31, 2026 or earlier.");
		await input.fill("12/31/2026");
		await userEvent.keyboard("{Tab}");
		expect(output()).toBe("2026-12-31");
	});

	it("opens a calendar on the value, starting the week on Sunday", async () => {
		const { screen, output, input } = await harness({
			value: d("2026-03-29"),
			today: d("2026-03-02"),
		});
		const dialog = await openCalendar(screen);
		await expect.element(dialog).toBeVisible();
		const grid = dialog.getByRole("grid", { name: "March 2026" });
		const headers = grid.getByRole("columnheader").all();
		expect(headers.map((h) => h.element().textContent)).toEqual([
			"Sun",
			"Mon",
			"Tue",
			"Wed",
			"Thu",
			"Fri",
			"Sat",
		]);
		expect(headers[0]!.element().getAttribute("abbr")).toBe("Sunday");
		const day = grid.getByRole("button", { name: "Sunday, March 29, 2026" });
		expect(document.activeElement).toBe(day.element());
		expect(day.element().closest("td")?.getAttribute("aria-selected")).toBe(
			"true",
		);
		await expect
			.element(grid.getByRole("button", { name: "Monday, March 2, 2026" }))
			.toHaveAttribute("aria-current", "date");
		await expectNoAxeViolationsInBothThemes(document.body);
		await grid.getByRole("button", { name: "Tuesday, March 31, 2026" }).click();
		expect(output()).toBe("2026-03-31");
		expect(isOpen()).toBe(false);
		expect(document.activeElement).toBe(input.element());
	});

	it("moves through the days with the keyboard and picks with Enter", async () => {
		const { screen, output } = await harness({ value: d("2026-03-31") });
		const dialog = await openCalendar(screen);
		const focusedDay = () => document.activeElement?.getAttribute("data-date");
		await userEvent.keyboard("{ArrowRight}");
		expect(focusedDay()).toBe("2026-04-01");
		await expect
			.element(dialog.getByRole("grid", { name: "April 2026" }))
			.toBeVisible();
		await userEvent.keyboard("{ArrowUp}{ArrowLeft}{ArrowDown}");
		expect(focusedDay()).toBe("2026-03-31");
		await userEvent.keyboard("{Home}");
		expect(focusedDay()).toBe("2026-03-29");
		await userEvent.keyboard("{End}");
		expect(focusedDay()).toBe("2026-04-04");
		await userEvent.keyboard("{PageUp}");
		expect(focusedDay()).toBe("2026-03-04");
		await userEvent.keyboard("{Shift>}{PageDown}{/Shift}");
		expect(focusedDay()).toBe("2027-03-04");
		await userEvent.keyboard("x");
		expect(focusedDay()).toBe("2027-03-04");
		await userEvent.keyboard("{Enter}");
		expect(output()).toBe("2027-03-04");
	});

	it("follows the reading direction for the arrow keys", async () => {
		document.documentElement.dir = "rtl";
		try {
			const { screen } = await harness({ value: d("2026-03-10") });
			await openCalendar(screen);
			await userEvent.keyboard("{ArrowLeft}");
			expect(document.activeElement?.getAttribute("data-date")).toBe(
				"2026-03-11",
			);
			await userEvent.keyboard("{ArrowRight}{ArrowRight}");
			expect(document.activeElement?.getAttribute("data-date")).toBe(
				"2026-03-09",
			);
		} finally {
			document.documentElement.dir = "ltr";
		}
	});

	it("keeps the calendar within min and max", async () => {
		const { screen, output } = await harness({
			min: d("2026-12-03"),
			max: d("2027-01-05"),
			today: d("2026-11-15"),
		});
		const dialog = await openCalendar(screen);
		expect(document.activeElement?.getAttribute("data-date")).toBe(
			"2026-12-03",
		);
		const previous = dialog.getByRole("button", { name: "Previous month" });
		const next = dialog.getByRole("button", { name: "Next month" });
		await expect.element(previous).toBeDisabled();
		const early = dialog.getByRole("button", {
			name: "Tuesday, December 1, 2026",
		});
		await expect.element(early).toHaveAttribute("aria-disabled", "true");
		await early.click({ force: true });
		expect(output()).toBe("none");
		await userEvent.keyboard("{ArrowLeft}");
		expect(document.activeElement?.getAttribute("data-date")).toBe(
			"2026-12-03",
		);
		await next.click();
		await expect
			.element(dialog.getByRole("grid", { name: "January 2027" }))
			.toBeVisible();
		await expect.element(next).toBeDisabled();
		await previous.click();
		await expect
			.element(dialog.getByRole("grid", { name: "December 2026" }))
			.toBeVisible();
		await userEvent.keyboard("{Escape}");
		expect(isOpen()).toBe(false);
		const again = await openCalendar(screen);
		await again
			.getByRole("button", { name: "Previous month" })
			.click({ force: true });
		await expect
			.element(again.getByRole("grid", { name: "December 2026" }))
			.toBeVisible();
	});

	it("opens on today, then on max, without a value", async () => {
		const first = await harness({ today: d("2026-05-05") });
		await openCalendar(first.screen);
		expect(document.activeElement?.getAttribute("data-date")).toBe(
			"2026-05-05",
		);
		await userEvent.keyboard("{Escape}");
		first.screen.unmount();
		const second = await harness({ max: d("2026-02-02") });
		await openCalendar(second.screen);
		expect(document.activeElement?.getAttribute("data-date")).toBe(
			"2026-02-02",
		);
		await userEvent.keyboard("{Escape}");
		second.screen.unmount();
		const third = await harness();
		await openCalendar(third.screen);
		expect(document.activeElement?.getAttribute("data-date")).toBe(
			Temporal.Now.plainDateISO().toString(),
		);
	});

	it("can be disabled, takes its own id and description, and meets the target size", async () => {
		const screen = await render(DatePicker, {
			id: "due",
			disabled: true,
			required: true,
			"aria-describedby": "note",
			class: "mt-1",
		});
		const input = screen.container.querySelector("input")!;
		expect(input.id).toBe("due");
		expect(input.disabled).toBe(true);
		expect(input.required).toBe(true);
		expect(input.getAttribute("aria-describedby")).toBe("note");
		expect(screen.container.querySelector('input[type="hidden"]')).toBeNull();
		screen.unmount();
		const enabled = await harness();
		const button = enabled.screen
			.getByRole("button", { name: "Choose date" })
			.element();
		await forEachPointer(async (mode) => {
			const min = mode === "coarse" ? 44 : 24;
			expect(button.getBoundingClientRect().height).toBeGreaterThanOrEqual(min);
			expect(
				enabled.input.element().getBoundingClientRect().height,
			).toBeGreaterThanOrEqual(min);
		});
		await openCalendar(enabled.screen);
		const day = document.activeElement!;
		await forEachPointer(async (mode) => {
			const min = mode === "coarse" ? 44 : 24;
			const box = day.getBoundingClientRect();
			expect(box.height).toBeGreaterThanOrEqual(min);
			expect(box.width).toBeGreaterThanOrEqual(min);
		});
	});
});

describe("DatePicker in German", () => {
	useLocale("de");

	it("uses the German format, names and first day of the week", async () => {
		const { screen, input, output } = await harness({ value: d("2026-03-29") });
		await expect.element(input).toHaveValue("29.03.2026");
		await input.fill("1.2.2026");
		await userEvent.keyboard("{Tab}");
		expect(output()).toBe("2026-02-01");
		await screen.getByRole("button", { name: "Datum auswählen" }).click();
		const grid = screen.getByRole("grid", { name: "Februar 2026" });
		expect(
			grid.getByRole("columnheader").all()[0]!.element().getAttribute("abbr"),
		).toBe("Montag");
		await expect
			.element(grid.getByRole("button", { name: "Sonntag, 1. Februar 2026" }))
			.toBeVisible();
		await expectNoAxeViolationsInBothThemes(document.body);
	});
});
