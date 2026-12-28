import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import DatesChoice from "./DatesChoice.svelte";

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

it("offers the dates by when they are now, and keeps the choice when one moves", async () => {
	const onchange = vi.fn();
	const date = (at: string, start = at) => ({ at, start });
	const screen = await render(DatesChoice, {
		props: {
			scope: "this",
			at: "2027-02-08",
			dates: [date("2027-02-01"), date("2027-02-08")],
			onchange,
		},
	});
	const choice = screen.getByRole("combobox", { name: "Date", exact: true });
	await expect.element(choice).toHaveValue("2027-02-08");
	await screen.rerender({
		dates: [date("2027-02-01"), date("2027-02-08", "2027-02-09T19:00:00")],
	});
	await expect.element(choice).toHaveValue("2027-02-08");
	const options = [...(choice.element() as HTMLSelectElement).options];
	// The samples show a time by its value and a day by its pattern.
	expect(options.map(({ text }) => text.trim())).toEqual([
		"{$day :date dateStyle=full}",
		"2027-02-09T19:00:00",
	]);
	await choice.selectOptions("2027-02-01");
	expect(onchange).toHaveBeenCalledOnce();
});
