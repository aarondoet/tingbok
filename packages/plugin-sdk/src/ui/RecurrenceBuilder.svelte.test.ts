import { afterEach, describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolations } from "../../../../tests/helpers/axe.ts";
import { forEachPointer } from "../../../../tests/helpers/pointer.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import "../../../../src/app.css";
import { newRecurrenceForm, type RecurrenceForm } from "../recurrence/index.ts";
import { Temporal } from "../time/index.ts";
import Example from "./RecurrenceBuilder.example.svelte";
import RecurrenceBuilder from "./RecurrenceBuilder.svelte";

useLocale("en");

const root = document.documentElement;
afterEach(() => {
	delete root.dataset.theme;
});

/** The text of every preview entry. */
const previewItems = (container: HTMLElement) =>
	[...container.querySelectorAll("ol li")].map((item) =>
		item.textContent?.trim(),
	);

describe("RecurrenceBuilder", () => {
	it("starts as a weekly repeat on Monday, with the first five occurrences", async () => {
		const screen = await render(Example);
		await expect
			.element(screen.getByRole("radio", { name: "Weekly" }))
			.toBeChecked();
		await expect
			.element(screen.getByRole("checkbox", { name: "Monday" }))
			.toBeChecked();
		const items = previewItems(screen.container);
		expect(items).toHaveLength(5);
		expect(items[0]).toMatch(/January 4, 2027/);
		expect(items[1]).toMatch(/January 11, 2027/);
	});

	it("names every field for the form", async () => {
		const { container } = await render(Example);
		for (const name of [
			"recurrence.freq",
			"recurrence.interval",
			"recurrence.weekdays[]",
			"recurrence.ordinal",
			"recurrence.weekday",
			"recurrence.date",
			"recurrence.time",
			"recurrence.end",
			"recurrence.count",
		]) {
			expect(container.querySelector(`[name="${name}"]`)).not.toBeNull();
		}
	});

	it("changes the preview to every other week when the interval is 2", async () => {
		const screen = await render(Example);
		const interval = screen.getByRole("spinbutton", { name: "Every" });
		await userEvent.fill(interval.element(), "2");
		await expect.element(screen.getByText("weeks")).toBeVisible();
		const items = previewItems(screen.container);
		expect(items[0]).toMatch(/January 4, 2027/);
		expect(items[1]).toMatch(/January 18, 2027/);
	});

	it("switches to a monthly repeat on a weekday of the month", async () => {
		const screen = await render(Example);
		await screen.getByRole("radio", { name: "Monthly" }).click();
		await expect
			.element(screen.getByRole("combobox", { name: "Weekday" }))
			.toBeVisible();
		await userEvent.selectOptions(
			screen
				.getByRole("combobox", { name: "Occurrence in the month" })
				.element(),
			"2",
		);
		await userEvent.selectOptions(
			screen.getByRole("combobox", { name: "Weekday" }).element(),
			"TU",
		);
		const items = previewItems(screen.container);
		expect(items[0]).toMatch(/January 12, 2027/);
		expect(items[1]).toMatch(/February 9, 2027/);
	});

	it("ends after a number of occurrences, and says so when the number is not valid", async () => {
		const screen = await render(Example);
		await screen
			.getByRole("radio", { name: "After a number of occurrences" })
			.click();
		const count = screen.getByRole("spinbutton", { name: "Occurrences" });
		await userEvent.fill(count.element(), "2");
		expect(previewItems(screen.container)).toHaveLength(2);
		await userEvent.fill(count.element(), "0");
		await expect
			.element(screen.getByText(/This repeat is not valid/))
			.toBeVisible();
	});

	it("says when a repeat has no occurrences", async () => {
		const screen = await render(Example);
		await screen.getByRole("radio", { name: "On a date" }).click();
		await userEvent.fill(
			screen.getByRole("textbox", { name: "Until" }).element(),
			"2026-12-01",
		);
		await userEvent.tab();
		await expect
			.element(screen.getByText("This repeat has no occurrences."))
			.toBeVisible();
	});

	it("is not valid without a start date or a time", async () => {
		const screen = await render(Example);
		await userEvent.fill(
			screen.getByRole("textbox", { name: "Start date" }).element(),
			"",
		);
		await userEvent.tab();
		await expect
			.element(screen.getByText(/This repeat is not valid/))
			.toBeVisible();
		await userEvent.fill(
			screen.getByRole("textbox", { name: "Time" }).element(),
			"",
		);
		await userEvent.tab();
		await expect
			.element(screen.getByText(/This repeat is not valid/))
			.toBeVisible();
	});

	it("is not valid with an end date that is cleared", async () => {
		const screen = await render(Example);
		await screen.getByRole("radio", { name: "On a date" }).click();
		const until = screen.getByRole("textbox", { name: "Until" });
		await userEvent.fill(until.element(), "2027-02-01");
		await userEvent.tab();
		expect(previewItems(screen.container)).toHaveLength(5);
		await userEvent.fill(until.element(), "");
		await userEvent.tab();
		await expect
			.element(screen.getByText(/This repeat is not valid/))
			.toBeVisible();
	});

	it("needs a weekday for a weekly repeat, and follows the checkboxes", async () => {
		const screen = await render(Example);
		await screen.getByRole("checkbox", { name: "Monday" }).click();
		await expect
			.element(screen.getByText(/This repeat is not valid/))
			.toBeVisible();
		await screen.getByRole("checkbox", { name: "Friday" }).click();
		expect(previewItems(screen.container)[0]).toMatch(/January 8, 2027/);
	});

	it("shows the singular unit when the interval is empty", async () => {
		const screen = await render(Example);
		await userEvent.fill(
			screen.getByRole("spinbutton", { name: "Every" }).element(),
			"",
		);
		const units = [...screen.container.querySelectorAll("span")].map((span) =>
			span.textContent?.trim(),
		);
		expect(units).toContain("week");
	});

	it("repeats every few days or years", async () => {
		const screen = await render(Example);
		await screen.getByRole("radio", { name: "Daily" }).click();
		expect(previewItems(screen.container)[1]).toMatch(/January 5, 2027/);
		await expect
			.element(screen.getByText("day", { exact: true }))
			.toBeVisible();
		await screen.getByRole("radio", { name: "Yearly" }).click();
		expect(previewItems(screen.container)[1]).toMatch(/January 4, 2028/);
		await expect
			.element(screen.getByText("year", { exact: true }))
			.toBeVisible();
	});

	it("repeats on the same day of the month, without a weekday to choose", async () => {
		const screen = await render(Example);
		await screen.getByRole("radio", { name: "Monthly" }).click();
		await screen
			.getByRole("combobox", { name: "Occurrence in the month" })
			.selectOptions("The same day of the month");
		expect(previewItems(screen.container)[1]).toMatch(/February 4, 2027/);
		expect(
			screen.getByRole("combobox", { name: "Weekday" }).query(),
		).toBeNull();
	});

	it("leaves the start to its form, for whole days and with fewer repeats", async () => {
		const form: RecurrenceForm = newRecurrenceForm({
			date: Temporal.PlainDate.from("2027-01-04"),
			time: "00:00",
		});
		const screen = await render(RecurrenceBuilder, {
			form,
			startFields: false,
			allDay: true,
			frequencies: ["WEEKLY"],
		});
		expect(screen.getByRole("textbox", { name: "Starts" }).query()).toBeNull();
		expect(screen.getByRole("radio", { name: "Monthly" }).query()).toBeNull();
		expect(previewItems(screen.container)[0]).toBe("Monday, January 4, 2027");
	});

	it("works with the keyboard: arrow keys move between the repeat options", async () => {
		const screen = await render(Example);
		await screen.getByRole("radio", { name: "Weekly" }).element().focus();
		await userEvent.keyboard("{ArrowDown}");
		await expect
			.element(screen.getByRole("radio", { name: "Monthly" }))
			.toBeChecked();
		await expect
			.element(screen.getByRole("combobox", { name: "Weekday" }))
			.toBeVisible();
	});

	it("reads and announces its preview as a live region", async () => {
		const { container } = await render(Example);
		expect(container.querySelector('[aria-live="polite"]')).not.toBeNull();
	});

	it.each(["light", "dark"])(
		"has no accessibility violations in %s",
		async (theme) => {
			root.dataset.theme = theme;
			const screen = await render(Example);
			await expectNoAxeViolations(screen.container);
		},
	);

	it("renders for a mouse and for a touch screen", async () => {
		await forEachPointer(async () => {
			const screen = await render(Example);
			await expect
				.element(screen.getByRole("radio", { name: "Weekly" }))
				.toBeVisible();
			screen.unmount();
		});
	});
});
