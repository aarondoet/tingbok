import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "../../../app.css";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";
import {
	type Answers,
	mountPluginComponent,
} from "../../../../tests/helpers/plugin-client/mount.ts";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import client from "./client.ts";
import RecipientWidget from "./RecipientWidget.svelte";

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

async function mount(value: string, answers: Answers) {
	const onchange = vi.fn();
	const mounted = await mountPluginComponent({
		pluginId: "builtin:mail",
		entry: client,
		target: RecipientWidget,
		props: { value, label: "Recipient", onchange },
		answers,
	});
	return { ...mounted, onchange };
}

it("is a plain text until some plugin has recipients, and when they cannot be loaded", async () => {
	for (const recipientTypes of [
		() => [],
		() => {
			throw new Error("down");
		},
	]) {
		const { screen, onchange } = await mount("@ada", { recipientTypes });
		const input = screen.getByRole("textbox", { name: "Recipient" });
		await expect.element(input).toHaveValue("@ada");
		await expect.element(screen.getByRole("combobox")).not.toBeInTheDocument();
		await input.fill("@bo");
		expect(onchange).toHaveBeenLastCalledWith("@bo");
		await screen.unmount();
	}
});

it("offers the recipients of other plugins by name, with the text they need", async () => {
	const { screen, onchange } = await mount("example:offices/holder:Chair", {
		recipientTypes: () => [
			{
				key: "example:offices/holder",
				label: "Holders of an office",
				valueLabel: "Office",
			},
		],
	});
	await expect
		.element(screen.getByRole("combobox", { name: "Kind of recipient" }))
		.toHaveValue("example:offices/holder");
	const office = screen.getByRole("textbox", { name: "Office" });
	await expect.element(office).toHaveValue("Chair");
	await expectNoAxeViolationsInBothThemes(screen.container);
	await office.fill("Treasurer");
	expect(onchange).toHaveBeenLastCalledWith("example:offices/holder:Treasurer");
	await screen
		.getByRole("combobox", { name: "Kind of recipient" })
		.selectOptions("Address or @handle");
	expect(onchange).toHaveBeenLastCalledWith("");
});
