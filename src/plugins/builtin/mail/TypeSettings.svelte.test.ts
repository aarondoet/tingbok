import type { TypeFormSectionProps } from "@tingbok/plugin-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../app.css";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";
import {
	type Answers,
	mountPluginComponent,
} from "../../../../tests/helpers/plugin-client/mount.ts";
import { forEachPointer } from "../../../../tests/helpers/pointer.ts";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import client from "./client.ts";
import TypeSettings from "./TypeSettings.svelte";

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

const fail = () => {
	throw new Error("no");
};

const empty = { subject: "", body: "" };
const templates = {
	en: { subject: "Minutes: {{ protocol.title }}", body: "See the PDF." },
	de: empty,
};
const languages = ["en", "de"];
const stored = {
	recipients: [
		{ target: "board@example.org", access: "internal" },
		{ target: "@ada", access: "public" },
	],
	dryRun: false,
	templates,
	languages,
};
/** What the form sends for `stored`: only the languages somebody wrote in. */
const sent = {
	recipients: stored.recipients,
	dryRun: false,
	templates: { en: templates.en },
};
const nothing = {
	recipients: [],
	dryRun: false,
	templates: {},
	languages,
};
const ok = { invalid: [], noTemplate: false, broken: [], warnings: [] };

/** Mounts the section in a form that keeps the registered save. */
async function mount(answers: Answers = {}) {
	const unregister = vi.fn();
	const registerSave = vi.fn<TypeFormSectionProps["registerSave"]>(
		() => unregister,
	);
	const mounted = await mountPluginComponent({
		pluginId: "builtin:mail",
		entry: client,
		target: TypeSettings,
		props: { typeId: "board", registerSave },
		answers: {
			typeSettings: () => structuredClone(stored),
			recipientTypes: () => [],
			saveTypeSettings: () => ok,
			...answers,
		},
	});
	const save = async () => {
		await vi.waitFor(() => expect(registerSave).toHaveBeenCalledTimes(1));
		return registerSave.mock.calls[0]![0]();
	};
	const saved = () =>
		mounted.call.mock.calls
			.filter(([, action]) => action === "saveTypeSettings")
			.map(([, , input]) => input);
	return { ...mounted, save, saved, registerSave, unregister };
}

describe("the mail settings of a type", () => {
	it("show what is stored, accessible with mouse and touch, and save it unchanged", async () => {
		const { screen, save, saved } = await mount();
		await expect
			.element(screen.getByRole("textbox", { name: /^Recipient 1/ }))
			.toHaveValue("board@example.org");
		await expect
			.element(screen.getByRole("combobox", { name: /recipient 1/ }))
			.toHaveValue("internal");
		await expect
			.element(screen.getByText(/even if they have no access/))
			.toBeVisible();
		await expect
			.element(screen.getByText(/such as {{ protocol.title }} are replaced/))
			.toBeVisible();
		await forEachPointer(async () => {
			await expectNoAxeViolationsInBothThemes(screen.container);
		});
		expect(await save()).toBe(true);
		expect(saved()).toEqual([{ typeId: "board", ...sent }]);
		await expect
			.element(screen.getByText("The mail settings were saved."))
			.toBeVisible();
	});

	it("take a recipient, a dry run and the templates, which a type without recipients does not show", async () => {
		const { screen, save, saved } = await mount({
			typeSettings: () => structuredClone(nothing),
		});
		const add = screen.getByRole("button", { name: "Add recipient" });
		await add.click();
		const target = screen.getByRole("textbox", { name: /^Recipient 1/ });
		await expect.element(target).toHaveFocus();
		await target.fill("@board");
		// An empty line is no recipient.
		await add.click();
		await expect
			.element(screen.getByRole("textbox", { name: /^Recipient 2/ }))
			.toHaveFocus();
		await screen
			.getByRole("combobox", { name: /recipient 1/ })
			.selectOptions("internal");
		await screen.getByRole("checkbox", { name: /dry run/ }).click();
		const german = screen.getByRole("group", { name: "Deutsch" });
		await german.getByRole("textbox", { name: "Subject" }).fill("Protokoll");
		await german.getByRole("textbox", { name: "Body" }).fill("Siehe PDF.");
		expect(await save()).toBe(true);
		expect(saved()).toEqual([
			{
				typeId: "board",
				recipients: [{ target: "@board", access: "internal" }],
				dryRun: true,
				templates: {
					de: { subject: "Protokoll", body: "Siehe PDF." },
				},
			},
		]);
	});

	it("remove a recipient, and hide the templates with the last one", async () => {
		const { screen, save, saved } = await mount();
		const remove = screen.getByRole("button", { name: "Remove recipient 1" });
		await remove.click();
		await expect
			.element(screen.getByRole("textbox", { name: /^Recipient 1/ }))
			.toHaveValue("@ada");
		await expect
			.element(screen.getByRole("button", { name: "Add recipient" }))
			.toHaveFocus();
		await remove.click();
		await expect
			.element(screen.getByRole("group", { name: "English" }))
			.not.toBeInTheDocument();
		await save();
		expect(saved()).toEqual([{ typeId: "board", ...sent, recipients: [] }]);
	});

	it("mark a wrong recipient and a missing template, and say that nothing was saved", async () => {
		const { screen, save } = await mount({
			saveTypeSettings: () => ({ ...ok, invalid: [1], noTemplate: true }),
		});
		expect(await save()).toBe(false);
		const second = screen.getByRole("textbox", { name: /^Recipient 2/ });
		await expect
			.element(second)
			.toHaveAccessibleDescription(/a handle that starts with @/);
		await expect
			.element(screen.getByRole("textbox", { name: /^Recipient 1/ }))
			.toHaveAccessibleDescription("");
		await expect
			.element(screen.getByText(/in at least one language/))
			.toBeVisible();
		await expect
			.element(screen.getByText(/The mail settings were not saved/))
			.toBeVisible();
		// The marks name lines of the list that was sent.
		await screen.getByRole("button", { name: "Remove recipient 2" }).click();
		await expect
			.element(screen.getByText(/in at least one language/))
			.not.toBeInTheDocument();
	});

	it("mark each text of a template that cannot be rendered, with the reason", async () => {
		const { screen, save } = await mount({
			saveTypeSettings: () => ({
				...ok,
				broken: [
					{ language: "en", field: "body", message: "tag not closed, line:2" },
					{ language: "de", field: "subject", message: "no such filter" },
				],
			}),
		});
		expect(await save()).toBe(false);
		const text = (group: string, name: string) =>
			screen.getByRole("group", { name: group }).getByRole("textbox", { name });
		await expect
			.element(text("English", "Body"))
			.toHaveAccessibleDescription(
				/The template has an error: .?tag not closed, line:2/,
			);
		await expect
			.element(text("Deutsch", "Subject"))
			.toHaveAccessibleDescription(/no such filter/);
		await expect
			.element(text("English", "Subject"))
			.toHaveAccessibleDescription("");
		await expect
			.element(screen.getByText(/The mail settings were not saved/))
			.toBeVisible();
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("warn about handles that reach nobody now", async () => {
		const { screen, save } = await mount({
			saveTypeSettings: () => ({
				...ok,
				warnings: [
					{ target: "@nobody", reason: "unknown-handle" },
					{ target: "@old", reason: "archived" },
					{ target: "@ada", reason: "people-unavailable" },
				],
			}),
		});
		expect(await save()).toBe(true);
		for (const text of [
			/^@nobody is unknown/,
			/^@old is archived/,
			/^@ada gets no mail while the People plugin/,
		]) {
			await expect.element(screen.getByText(text)).toBeVisible();
		}
	});

	it("warn twice about a handle that is entered twice", async () => {
		const warning = { target: "@nobody", reason: "unknown-handle" };
		const { screen, save } = await mount({
			saveTypeSettings: () => ({ ...ok, warnings: [warning, warning] }),
		});
		expect(await save()).toBe(true);
		await expect
			.poll(() => screen.getByText(/^@nobody is unknown/).elements().length)
			.toBe(2);
	});

	it("offer every language of the instance, and any other with a template, by its own name", async () => {
		const { screen, save, saved } = await mount({
			typeSettings: () => ({
				...structuredClone(stored),
				templates: { it: { subject: "Verbale", body: "In allegato." } },
				languages: ["en", "fr"],
			}),
		});
		for (const name of ["English", "français", "italiano"]) {
			await expect
				.element(screen.getByRole("group", { name }))
				.toBeInTheDocument();
		}
		expect(await save()).toBe(true);
		expect(saved()).toMatchObject([
			{ templates: { it: { subject: "Verbale", body: "In allegato." } } },
		]);
	});

	it("offer the recipients of other plugins", async () => {
		const { screen, save, saved } = await mount({
			recipientTypes: () => [
				{
					key: "example:offices/holder",
					label: "Holders of an office",
					valueLabel: "Office",
				},
				{ key: "example:offices/all", label: "Everybody with an office" },
			],
			saveTypeSettings: () => ({
				...ok,
				warnings: [{ target: "example:gone/x", reason: "unknown-type" }],
			}),
		});
		const kind = (number: number) =>
			screen.getByRole("combobox", { name: `Kind of recipient ${number}` });
		await expect.element(kind(1)).toHaveValue("");
		await kind(1).selectOptions("Holders of an office");
		await screen.getByRole("textbox", { name: "Office" }).fill("Chair");
		await kind(2).selectOptions("Everybody with an office");
		await expect
			.element(screen.getByRole("textbox", { name: /^Recipient/ }))
			.not.toBeInTheDocument();
		await forEachPointer(async () => {
			await expectNoAxeViolationsInBothThemes(screen.container);
		});
		expect(await save()).toBe(true);
		expect(saved()).toMatchObject([
			{
				recipients: [
					{ target: "example:offices/holder:Chair", access: "internal" },
					{ target: "example:offices/all", access: "public" },
				],
			},
		]);
		await expect
			.element(screen.getByText(/^example:gone\/x: nobody gets mail/))
			.toBeVisible();
		await kind(1).selectOptions("Address or @handle");
		await expect
			.element(screen.getByRole("textbox", { name: /^Recipient 1/ }))
			.toHaveValue("");
	});

	it("says when saving failed", async () => {
		const { screen, save } = await mount({ saveTypeSettings: fail });
		expect(await save()).toBe(false);
		await expect
			.element(screen.getByText("The mail settings could not be saved."))
			.toBeVisible();
	});

	it("registers no save when the settings could not be loaded", async () => {
		const { screen, registerSave } = await mount({ typeSettings: fail });
		await expect
			.element(screen.getByText("The mail settings could not be loaded."))
			.toBeVisible();
		expect(registerSave).not.toHaveBeenCalled();
	});

	it("says that it loads, and takes its save back when it leaves the form", async () => {
		let answer: (value: unknown) => void = () => {};
		const { screen, registerSave, unregister } = await mount({
			typeSettings: () => new Promise((resolve) => (answer = resolve)),
		});
		await expect
			.element(screen.getByText("Loading the mail settings…"))
			.toBeVisible();
		expect(registerSave).not.toHaveBeenCalled();
		answer(stored);
		await vi.waitFor(() => expect(registerSave).toHaveBeenCalledTimes(1));
		await screen.unmount();
		expect(unregister).toHaveBeenCalledTimes(1);
	});
});
