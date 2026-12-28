import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";
import { mountPluginComponent } from "../../../../tests/helpers/plugin-client/mount.ts";
import { forEachPointer } from "../../../../tests/helpers/pointer.ts";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import client from "./client.ts";
import EventCancel from "./EventCancel.svelte";

vi.mock("./i18n.gen.js", async () => {
	const { englishSamples } =
		await import("../../../../tests/helpers/plugin-client/mount.ts");
	const { default: messages } = await import("./messages/english.ts");
	return englishSamples(messages);
});
beforeEach(() =>
	setContextProvider(() => ({ locale: "en", sources: [0], epoch: 0 })),
);
afterEach(() => setContextProvider(() => undefined));

async function mount(dates: { at: string; start: string }[]) {
	const onconfirm = vi.fn();
	const onabort = vi.fn();
	const { screen } = await mountPluginComponent({
		pluginId: "builtin:calendar",
		entry: client,
		target: EventCancel,
		props: { title: "Dinner", dates, onconfirm, onabort },
		answers: {},
	});
	return { screen, onconfirm, onabort };
}

describe("the question before an event is cancelled", () => {
	it("asks for a single event without a choice of dates", async () => {
		const { screen, onconfirm } = await mount([]);
		await expect.element(screen.getByText("Cancel “Dinner”?")).toBeVisible();
		expect(screen.getByRole("combobox").query()).toBeNull();
		await screen.getByRole("button", { name: "Cancel event" }).click();
		expect(onconfirm).toHaveBeenCalledExactlyOnceWith({ scope: "all" });
	});

	it("offers one date of a series first, and the following or all", async () => {
		const { screen, onconfirm } = await mount([
			{ at: "2027-02-01", start: "2027-02-01" },
			{ at: "2027-02-08", start: "2027-02-08" },
		]);
		const scope = screen.getByRole("combobox", { name: "Which dates?" });
		await expect.element(scope).toHaveValue("this");
		await forEachPointer(async () => {
			await expectNoAxeViolationsInBothThemes(document.body);
		});
		const confirm = screen.getByRole("button", { name: "Cancel event" });
		await scope.selectOptions("This date and all following");
		await screen
			.getByRole("combobox", { name: "Date", exact: true })
			.selectOptions("2027-02-08");
		await confirm.click();
		expect(onconfirm).toHaveBeenLastCalledWith({
			scope: "following",
			at: "2027-02-08",
		});
	});

	it("names no date for the whole series, and can be left", async () => {
		const { screen, onconfirm, onabort } = await mount([
			{ at: "2027-02-01", start: "2027-02-01" },
		]);
		await screen
			.getByRole("combobox", { name: "Which dates?" })
			.selectOptions("The whole series");
		expect(
			screen.getByRole("combobox", { name: "Date", exact: true }).query(),
		).toBeNull();
		await screen.getByRole("button", { name: "Cancel", exact: true }).click();
		expect(onabort).toHaveBeenCalledOnce();
		expect(onconfirm).not.toHaveBeenCalled();
	});
});
