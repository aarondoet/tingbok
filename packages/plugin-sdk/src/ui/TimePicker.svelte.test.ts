import { describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import Harness from "../../../../tests/fixtures/ui/TimePickerHarness.svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { forEachPointer } from "../../../../tests/helpers/pointer.ts";
import { Temporal } from "../time/index.ts";
import Example from "./TimePicker.example.svelte";
import TimePicker from "./TimePicker.svelte";

const t = (text: string) => Temporal.PlainTime.from(text);

async function harness(props: Record<string, unknown> = {}) {
	const screen = await render(Harness, props);
	const input = screen.getByRole("textbox", { name: "Time" });
	const output = () => screen.container.querySelector("output")!.textContent;
	const form = screen.container.querySelector("form")!;
	const sent = () => new FormData(form).get("time");
	return { screen, input, output, sent };
}

const isOpen = () => document.querySelector("[popover]:popover-open") !== null;
const focusedTime = () => document.activeElement?.textContent?.trim();

async function openList(
	screen: Awaited<ReturnType<typeof render>>,
	name = "Choose time",
) {
	await screen.getByRole("button", { name }).click();
	await expect
		.poll(() => document.activeElement?.getAttribute("role"))
		.toBe("option");
}

describe("TimePicker in English", () => {
	useLocale("en");

	it("shows the time on a 12-hour clock and sends it as HH:MM, accessible in both themes", async () => {
		const screen = await render(Example);
		const input = screen.getByRole("textbox", { name: "Start" });
		await expect.element(input).toHaveValue("2:30 AM");
		expect(input.element().getAttribute("name")).toBeNull();
		// The browser's own time field sends the value; with JavaScript it is hidden.
		const native = screen.container.querySelector<HTMLInputElement>(
			'input[type="time"][name="start"]',
		)!;
		expect(native.value).toBe("02:30");
		expect(native.step).toBe("1800");
		expect(getComputedStyle(native).display).toBe("none");
		expect(native.required).toBe(false);
		await expectNoAxeViolationsInBothThemes(screen.container);
		await input.fill("3:15 AM");
		await userEvent.keyboard("{Tab}");
		expect(native.value).toBe("03:15");
		const reminder = screen.container.querySelector<HTMLInputElement>(
			'input[type="time"][name="reminder"]',
		)!;
		expect([reminder.min, reminder.max, reminder.step]).toEqual([
			"08:00",
			"18:00",
			"900",
		]);
	});

	it("takes a value from the browser's time field", async () => {
		const { screen, output, input } = await harness();
		const native =
			screen.container.querySelector<HTMLInputElement>('input[type="time"]')!;
		native.value = "07:45";
		native.dispatchEvent(new Event("input", { bubbles: true }));
		await expect.poll(output).toBe("07:45:00");
		await expect.element(input).toHaveValue("7:45 AM");
		native.value = "";
		native.dispatchEvent(new Event("input", { bubbles: true }));
		await expect.poll(output).toBe("none");
	});

	it("opens on the current time, marks it, and goes back to it with Now", async () => {
		const { screen } = await harness({ now: t("09:40") });
		await openList(screen);
		expect(focusedTime()).toBe("9:30 AM");
		const list = screen.getByRole("listbox", { name: "Choose time" });
		await expect
			.element(list.getByRole("option", { name: "9:30 AM" }))
			.toHaveAttribute("aria-current", "time");
		expect(
			list
				.getByRole("option", { name: "10:00 AM" })
				.element()
				.getAttribute("aria-current"),
		).toBeNull();
		await expectNoAxeViolationsInBothThemes(document.body);
		await userEvent.keyboard("{ArrowDown}{ArrowDown}{ArrowDown}");
		expect(focusedTime()).toBe("11:00 AM");
		await screen.getByRole("button", { name: "Now" }).click();
		expect(focusedTime()).toBe("9:30 AM");
		const box = document.activeElement!.getBoundingClientRect();
		const view = list.element().getBoundingClientRect();
		expect(box.top).toBeGreaterThanOrEqual(view.top - 1);
		expect(box.bottom).toBeLessThanOrEqual(view.bottom + 1);
		await userEvent.keyboard("{Enter}");
		await screen.unmount();
		const chosen = await harness({ now: t("09:40"), value: t("14:00") });
		await openList(chosen.screen);
		expect(focusedTime()).toBe("2:00 PM");
	});

	it("takes the current time from the clock in the zone, or the browser's", async () => {
		for (const props of [{ timeZone: "Pacific/Kiritimati" }, {}]) {
			const screen = await render(TimePicker, { ...props, step: 60 });
			await openList(screen);
			const marked = document.querySelectorAll('[aria-current="time"]');
			expect(marked).toHaveLength(1);
			expect(document.activeElement).toBe(marked[0]);
			await userEvent.keyboard("{Escape}");
			screen.unmount();
		}
	});

	it("explains a time the clocks skip that day", async () => {
		const screen = await render(Example);
		await expect
			.element(screen.getByRole("textbox", { name: "Start" }))
			.toHaveAccessibleDescription(
				"The clocks go forward that day, so this time does not exist. It becomes 3:30 AM.",
			);
	});

	it("explains a time that occurs twice, and nothing on other days", async () => {
		const { input } = await harness({
			value: t("02:30"),
			date: Temporal.PlainDate.from("2026-10-25"),
			timeZone: "Europe/Berlin",
		});
		await expect
			.element(input)
			.toHaveAccessibleDescription(
				"The clocks go back that day, so this time occurs twice. The first one counts.",
			);
		await input.fill("3:30 AM");
		await userEvent.keyboard("{Tab}");
		await expect.element(input).toHaveAccessibleDescription("");
	});

	it("reads typed times and blocks the form on one it cannot read", async () => {
		const { screen, input, output, sent } = await harness();
		await input.fill("2:30 pm");
		await userEvent.keyboard("{Tab}");
		expect(output()).toBe("14:30:00");
		await expect.element(input).toHaveValue("2:30 PM");
		expect(sent()).toBe("14:30");
		await input.fill("0915");
		await userEvent.keyboard("{Enter}{Tab}");
		expect(output()).toBe("09:15:00");
		await input.fill("25:00");
		await userEvent.keyboard("{Tab}");
		expect(output()).toBe("none");
		await expect.element(input).toHaveAttribute("aria-invalid", "true");
		await expect
			.element(input)
			.toHaveAccessibleDescription("Enter a time like 1:45 PM.");
		expect(screen.container.querySelector("form")!.checkValidity()).toBe(false);
		await input.fill("");
		await userEvent.keyboard("{Tab}");
		expect(output()).toBe("none");
		await expect.element(input).not.toHaveAttribute("aria-invalid");
	});

	it("rejects times outside min and max", async () => {
		const { input, output } = await harness({
			min: t("08:00"),
			max: t("18:00"),
		});
		await input.fill("7:59 AM");
		await userEvent.keyboard("{Tab}");
		await expect
			.element(input)
			.toHaveAccessibleDescription("Choose 8:00 AM or later.");
		await input.fill("6:01 PM");
		await userEvent.keyboard("{Tab}");
		await expect
			.element(input)
			.toHaveAccessibleDescription("Choose 6:00 PM or earlier.");
		expect(output()).toBe("none");
	});

	it("picks from the list with the mouse", async () => {
		const { screen, output, input } = await harness({
			min: t("08:00"),
			max: t("10:00"),
			step: 60,
		});
		await openList(screen);
		const list = screen.getByRole("listbox", { name: "Choose time" });
		expect(
			list
				.getByRole("option")
				.all()
				.map((o) => o.element().textContent?.trim()),
		).toEqual(["8:00 AM", "9:00 AM", "10:00 AM"]);
		expect(focusedTime()).toBe("8:00 AM");
		await expectNoAxeViolationsInBothThemes(document.body);
		await list.getByRole("option", { name: "9:00 AM" }).click();
		expect(output()).toBe("09:00:00");
		expect(isOpen()).toBe(false);
		expect(document.activeElement).toBe(input.element());
		await openList(screen);
		await expect
			.element(screen.getByRole("option", { name: "9:00 AM" }))
			.toHaveAttribute("aria-selected", "true");
	});

	it("moves through the list with the keyboard and picks with Enter or Space", async () => {
		const { screen, output } = await harness({ value: t("10:10") });
		await openList(screen);
		expect(focusedTime()).toBe("10:00 AM");
		await userEvent.keyboard("{ArrowDown}");
		expect(focusedTime()).toBe("10:30 AM");
		await userEvent.keyboard("{ArrowUp}{ArrowUp}");
		expect(focusedTime()).toBe("9:30 AM");
		await userEvent.keyboard("{PageDown}");
		expect(focusedTime()).toBe("12:00 PM");
		await userEvent.keyboard("{PageUp}");
		expect(focusedTime()).toBe("9:30 AM");
		await userEvent.keyboard("{End}{ArrowDown}");
		expect(focusedTime()).toBe("11:30 PM");
		await userEvent.keyboard("{Home}{ArrowUp}");
		expect(focusedTime()).toBe("12:00 AM");
		await userEvent.keyboard("x");
		expect(focusedTime()).toBe("12:00 AM");
		await userEvent.keyboard("{Enter}");
		expect(output()).toBe("00:00:00");
		await openList(screen);
		await userEvent.keyboard("{ArrowDown}[Space]");
		expect(output()).toBe("00:30:00");
	});

	it("opens on the last time when the value is after the list, and closes with Escape", async () => {
		const { screen } = await harness({ value: t("23:59"), max: t("12:00") });
		await openList(screen);
		expect(focusedTime()).toBe("12:00 PM");
		await userEvent.keyboard("{Escape}");
		expect(isOpen()).toBe(false);
	});

	it("can be disabled, takes its own id and description, and meets the target size", async () => {
		const screen = await render(TimePicker, {
			id: "at",
			disabled: true,
			required: true,
			"aria-describedby": "note",
			class: "mt-1",
		});
		const own = screen.container.querySelector("input")!;
		expect(own.id).toBe("at");
		expect(own.disabled).toBe(true);
		expect(own.required).toBe(true);
		expect(own.getAttribute("aria-describedby")).toBe("note");
		expect(screen.container.querySelector('input[type="hidden"]')).toBeNull();
		screen.unmount();
		const enabled = await harness();
		const button = enabled.screen
			.getByRole("button", { name: "Choose time" })
			.element();
		await forEachPointer(async (mode) => {
			const min = mode === "coarse" ? 44 : 24;
			expect(button.getBoundingClientRect().height).toBeGreaterThanOrEqual(min);
		});
		await openList(enabled.screen);
		const option = document.activeElement!;
		await forEachPointer(async (mode) => {
			const min = mode === "coarse" ? 44 : 24;
			expect(option.getBoundingClientRect().height).toBeGreaterThanOrEqual(min);
		});
	});
});

describe("TimePicker in German", () => {
	useLocale("de");

	it("uses the 24-hour clock and German texts", async () => {
		const { screen, input, output } = await harness({
			value: t("02:30"),
			date: Temporal.PlainDate.from("2026-03-29"),
			timeZone: "Europe/Berlin",
		});
		await expect.element(input).toHaveValue("02:30");
		await expect
			.element(input)
			.toHaveAccessibleDescription(
				"Wegen der Zeitumstellung gibt es diese Uhrzeit an dem Tag nicht. Sie wird zu 03:30.",
			);
		await input.fill("14.45");
		await userEvent.keyboard("{Tab}");
		expect(output()).toBe("14:45:00");
		await openList(screen, "Uhrzeit auswählen");
		expect(focusedTime()).toBe("14:30");
		await expectNoAxeViolationsInBothThemes(document.body);
	});
});
