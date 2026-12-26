import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { Temporal } from "@tingbok/plugin-sdk/time";
import "../../../app.css";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import { expectNoAxeViolations } from "../../../../tests/helpers/axe.ts";
import { forEachPointer } from "../../../../tests/helpers/pointer.ts";
import ReminderField from "./ReminderField.svelte";

vi.mock("./i18n.gen.js", async () => {
	const { englishSamples } =
		await import("../../../../tests/helpers/plugin-client/mount.ts");
	const { default: texts } = await import("./messages/en.json");
	return englishSamples(texts);
});

beforeEach(() =>
	setContextProvider(() => ({ locale: "en", sources: [0], epoch: 0 })),
);
afterEach(() => setContextProvider(() => undefined));

/** The field with its label, as the form shows it. */
async function show(value: unknown, draftedAt?: Temporal.Instant) {
	const onchange = vi.fn();
	const label = document.createElement("label");
	label.htmlFor = "remind";
	label.textContent = "remind";
	document.body.append(label);
	const props = {
		id: "remind",
		value,
		required: false,
		onchange,
		protocolId: "p-1",
		locale: "en",
		timeZone: "Europe/Berlin",
		draftedAt,
	};
	const screen = await render(ReminderField, props);
	return {
		screen,
		onchange,
		props,
		field: screen.getByRole("textbox"),
		convert: screen.getByRole("button", { name: "Convert to explicit time" }),
		done: () => label.remove(),
	};
}

describe("the reminder of a todo block", () => {
	it("says what a relative reminder counts from, and makes it explicit", async () => {
		await forEachPointer(async () => {
			const { field, convert, onchange, screen, props, done } = await show(
				"+10h",
				Temporal.Instant.from("2026-12-11T10:00:00Z"),
			);
			await expect.element(field).toHaveValue("+10h");
			await expect
				.element(field)
				.toHaveAccessibleDescription(/becomes a draft/);
			await expectNoAxeViolations(document.body);
			await convert.click();
			expect(onchange).toHaveBeenCalledWith("2026-12-11 21:00");
			await screen.rerender({ ...props, value: "2026-12-11 21:00" });
			await expect.element(field).toHaveValue("2026-12-11 21:00");
			await expect.element(field).not.toHaveAttribute("aria-describedby");
			expect(convert.query()).toBeNull();
			await screen.unmount();
			done();
		});
	});

	it("counts from now while the protocol is no draft yet", async () => {
		const { convert, onchange, done } = await show("+1h");
		await convert.click();
		const written = String(onchange.mock.calls[0]![0]).replace(" ", "T");
		const until = Temporal.Now.zonedDateTimeISO("Europe/Berlin").until(
			Temporal.PlainDateTime.from(written).toZonedDateTime("Europe/Berlin"),
		);
		expect(until.total("minutes")).toBeGreaterThan(57);
		expect(until.total("minutes")).toBeLessThanOrEqual(60);
		done();
	});

	it("writes what is typed, and removes the field when it is emptied", async () => {
		const { field, onchange, done } = await show(undefined);
		await expect.element(field).toHaveValue("");
		await field.fill("+2d");
		await userEvent.keyboard("{Tab}");
		expect(onchange).toHaveBeenLastCalledWith("+2d");
		await field.fill(" ");
		await userEvent.keyboard("{Tab}");
		expect(onchange).toHaveBeenLastCalledWith(undefined);
		done();
	});
});
