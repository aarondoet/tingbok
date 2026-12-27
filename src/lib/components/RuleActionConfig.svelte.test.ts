import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import * as v from "valibot";
import { settingsFields } from "../../../packages/plugin-sdk/src/runtime/settings-schema.ts";
import { expectNoAxeViolationsInBothThemes } from "../../../tests/helpers/axe.ts";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import Provide from "../../../tests/helpers/plugin-client/Provide.svelte";
import Widget from "../../../tests/helpers/plugin-client/Widget.svelte";
import "../../app.css";
import { callPluginAction } from "#lib/remote/plugin-actions.remote.ts";
import RuleActionConfig from "./RuleActionConfig.svelte";

vi.mock("#lib/remote/plugin-actions.remote.ts", () => ({
	callPluginAction: vi.fn(),
}));

useLocale("en");

const call = vi.mocked(callPluginAction);

// A small schema with a title per field, as the plugins' own actions declare theirs.
const schema = v.object({
	subject: v.pipe(v.optional(v.string(), ""), v.title("subject_label")),
});
const fields = settingsFields(schema);
const texts = { subject_label: "Subject", label_text: "Invitation" };

const protocols = [
	{ id: "p-1", slug: "2027-03-28-board" },
	{ id: "p-2", slug: "2027-04-04-board" },
];

const languages = [
	{ tag: "de", label: "German" },
	{ tag: "en", label: "English" },
	{ tag: "fr", label: "French" },
];

const common = {
	field: "rules[0].config",
	plugin: "builtin:mail",
	fields,
	texts,
	config: {},
	protocols,
	label: "Invitation",
	preview: "previewRule",
	test: "testRule",
	typeId: "t-1",
	languages,
} as const;

const root = document.documentElement;
afterEach(() => {
	root.lang = "";
});

beforeEach(() => {
	call.mockReset();
});

describe("RuleActionConfig", () => {
	it("renders the action's fields and posts the stored settings in a hidden field", async () => {
		const screen = await render(RuleActionConfig, {
			...common,
			config: { subject: "Board" },
		});
		await expect.element(screen.getByLabelText("Subject")).toHaveValue("Board");
		expect(
			screen.container.querySelector<HTMLInputElement>(
				"input[name='rules[0].config']",
			)?.value,
		).toBe('{"subject":"Board"}');
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("shows the control of a plugin for a field that names it, and a plain text without it", async () => {
		const props = {
			...common,
			fields: settingsFields(
				v.object({
					target: v.pipe(
						v.string(),
						v.metadata({ widget: "builtin:mail/recipient" }),
						v.title("subject_label"),
					),
				}),
			),
			config: { target: "@ada" },
		};
		const plain = await render(RuleActionConfig, props);
		await expect
			.element(plain.getByRole("textbox", { name: "Subject" }))
			.toHaveValue("@ada");
		await plain.unmount();
		const runtime = {
			settingWidgets: () => ["builtin:mail/recipient"],
			slots: () => [{ plugin: "builtin:mail", order: 0, component: Widget }],
		};
		const screen = await render(Provide, {
			props: { runtime: runtime as never, target: RuleActionConfig, props },
		});
		await screen.getByRole("button", { name: "Subject: @ada" }).click();
		await expect
			.poll(
				() =>
					screen.container.querySelector<HTMLInputElement>(
						"input[name='rules[0].config']",
					)?.value,
			)
			.toBe('{"target":"g-7"}');
	});

	it("keeps the hidden field in step with the fields the administrator edits", async () => {
		const screen = await render(RuleActionConfig, common);
		await screen.getByLabelText("Subject").fill("Agenda");
		await expect
			.poll(
				() =>
					screen.container.querySelector<HTMLInputElement>(
						"input[name='rules[0].config']",
					)?.value,
			)
			.toContain('"subject":"Agenda"');
	});

	it("previews the action for the chosen protocol and language", async () => {
		root.lang = "en";
		call.mockResolvedValue({
			title: "Subject: Invitation: Board",
			text: "Agenda:\npublic text",
		});
		const screen = await render(RuleActionConfig, {
			...common,
			config: { subject: "Board" },
		});
		await screen.getByRole("button", { name: "Preview" }).click();
		await expect
			.element(screen.getByText("Subject: Invitation: Board"))
			.toBeVisible();
		await expect
			.element(screen.getByText("Agenda:\npublic text", { exact: false }))
			.toBeVisible();
		expect(call).toHaveBeenLastCalledWith({
			plugin: "builtin:mail",
			name: "previewRule",
			input: {
				typeId: "t-1",
				protocolId: "p-1",
				locale: "en",
				config: { subject: "Board" },
			},
		});
		await expectNoAxeViolationsInBothThemes(screen.container);

		await screen.getByLabelText("Protocol").selectOptions("p-2");
		await screen.getByLabelText("Language").selectOptions("fr");
		await screen.getByRole("button", { name: "Preview" }).click();
		expect(call.mock.lastCall![0]).toMatchObject({
			input: { protocolId: "p-2", locale: "fr" },
		});
	});

	it("starts with the first language when the page's is not in the list", async () => {
		root.lang = "it";
		const screen = await render(RuleActionConfig, common);
		await expect.element(screen.getByLabelText("Language")).toHaveValue("de");
	});

	it("tests the action, and shows what the plugin says about it", async () => {
		call.mockResolvedValueOnce({ notice: "The test is on its way." });
		const screen = await render(RuleActionConfig, common);
		await screen.getByRole("button", { name: "Send a test to me" }).click();
		await expect
			.element(screen.getByRole("status"))
			.toHaveTextContent("The test is on its way.");
		expect(call.mock.lastCall![0]).toMatchObject({ name: "testRule" });
		call.mockResolvedValueOnce({ text: "Only a text" });
		await screen.getByRole("button", { name: "Preview" }).click();
		await expect
			.element(screen.getByRole("status"))
			.toHaveTextContent("Only a text");
	});

	it("offers only what the plugin has", async () => {
		const screen = await render(RuleActionConfig, {
			...common,
			test: undefined,
		});
		const preview = screen.getByRole("button", { name: "Preview" });
		const test = screen.getByRole("button", { name: "Send a test to me" });
		await expect.element(preview).toBeVisible();
		await expect.element(test).not.toBeInTheDocument();
		await screen.rerender({ preview: undefined, test: "testRule" });
		await expect.element(preview).not.toBeInTheDocument();
		await expect.element(test).toBeVisible();
		await screen.rerender({ test: undefined });
		await expect.element(test).not.toBeInTheDocument();
		await expect
			.element(screen.getByLabelText("Protocol"))
			.not.toBeInTheDocument();
	});

	it("reports a preview that cannot be made, and an answer the editor does not know", async () => {
		call.mockRejectedValueOnce(new Error("offline"));
		const screen = await render(RuleActionConfig, common);
		await screen.getByRole("button", { name: "Preview" }).click();
		await expect
			.element(screen.getByRole("alert"))
			.toHaveTextContent("The preview could not be made. Try again.");
		call.mockResolvedValueOnce({ unexpected: true });
		await screen.getByRole("button", { name: "Preview" }).click();
		await expect
			.element(screen.getByRole("alert"))
			.toHaveTextContent("The preview could not be made. Try again.");
	});

	it("says that a type without protocols has nothing to preview", async () => {
		const screen = await render(RuleActionConfig, {
			...common,
			protocols: [],
			languages: [],
		});
		await expect
			.element(
				screen.getByText(
					"This meeting type has no protocols yet, so there is nothing to preview.",
				),
			)
			.toBeVisible();
		expect(screen.getByRole("button", { name: "Preview" }).query()).toBeNull();
	});

	it("falls back to the key of a text it does not have", async () => {
		const screen = await render(RuleActionConfig, { ...common, texts: {} });
		await expect.element(screen.getByLabelText("subject_label")).toBeVisible();
	});
});
