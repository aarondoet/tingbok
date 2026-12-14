import { beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import * as v from "valibot";
import { settingsFields } from "../../../packages/plugin-sdk/src/runtime/settings-schema.ts";
import { expectNoAxeViolationsInBothThemes } from "../../../tests/helpers/axe.ts";
import { useLocale } from "../../../tests/helpers/i18n.ts";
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

beforeEach(() => {
	call.mockReset();
});

describe("RuleActionConfig", () => {
	it("renders the action's fields and posts the stored settings in a hidden field", async () => {
		const screen = await render(RuleActionConfig, {
			field: "rules[0].config",
			plugin: "builtin:mail",
			fields,
			texts,
			config: { subject: "Board" },
			protocols,
			label: "Invitation",
		});
		await expect.element(screen.getByLabelText("Subject")).toHaveValue("Board");
		expect(
			screen.container.querySelector<HTMLInputElement>(
				"input[name='rules[0].config']",
			)?.value,
		).toBe('{"subject":"Board"}');
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("keeps the hidden field in step with the fields the administrator edits", async () => {
		const screen = await render(RuleActionConfig, {
			field: "rules[0].config",
			plugin: "builtin:mail",
			fields,
			texts,
			config: {},
			protocols,
			label: "Invitation",
		});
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

	it("previews the rule's mail for the chosen protocol and language", async () => {
		call.mockResolvedValue({
			outcome: "ok",
			subject: "Invitation: Board",
			body: "Agenda:\npublic text",
		});
		const screen = await render(RuleActionConfig, {
			field: "rules[0].config",
			plugin: "builtin:mail",
			fields,
			texts,
			config: { subject: "Board" },
			protocols,
			label: "Invitation",
		});
		await screen.getByRole("button", { name: "Preview" }).click();
		await expect
			.element(screen.getByText("Subject: Invitation: Board"))
			.toBeVisible();
		await expect
			.element(screen.getByText("Agenda:\npublic text", { exact: false }))
			.toBeVisible();
		expect(call).toHaveBeenCalledWith({
			plugin: "builtin:mail",
			name: "previewRule",
			input: { protocolId: "p-1", locale: "en", config: { subject: "Board" } },
		});
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("previews the protocol the administrator picks", async () => {
		call.mockResolvedValueOnce({ outcome: "not-found" });
		const screen = await render(RuleActionConfig, {
			field: "rules[0].config",
			plugin: "builtin:mail",
			fields,
			texts,
			config: {},
			protocols,
			label: "Invitation",
		});
		await screen.getByLabelText("Protocol").selectOptions("p-2");
		await screen.getByRole("button", { name: "Preview" }).click();
		expect(call).toHaveBeenLastCalledWith({
			plugin: "builtin:mail",
			name: "previewRule",
			input: { protocolId: "p-2", locale: "en", config: {} },
		});
	});

	it("sends a test to the administrator and says so, and says why it cannot", async () => {
		call.mockResolvedValueOnce({ outcome: "queued", deliveryId: "d-1" });
		const screen = await render(RuleActionConfig, {
			field: "rules[0].config",
			plugin: "builtin:mail",
			fields,
			texts,
			config: {},
			protocols,
			label: "Invitation",
		});
		await screen.getByLabelText("Language").selectOptions("de");
		await screen.getByRole("button", { name: "Send a test to me" }).click();
		await expect
			.element(
				screen.getByText("The test mail is queued and will arrive shortly."),
			)
			.toBeVisible();
		expect(call).toHaveBeenLastCalledWith({
			plugin: "builtin:mail",
			name: "testRule",
			input: { protocolId: "p-1", locale: "de", config: {} },
		});
		call.mockResolvedValueOnce({ outcome: "no-template" });
		await screen.getByRole("button", { name: "Preview" }).click();
		await expect
			.element(screen.getByText("This language has no complete template yet."))
			.toBeVisible();
	});

	it("reports a preview that cannot be made, and a shape the editor does not know", async () => {
		call.mockRejectedValueOnce(new Error("offline"));
		const screen = await render(RuleActionConfig, {
			field: "rules[0].config",
			plugin: "builtin:mail",
			fields,
			texts,
			config: {},
			protocols,
			label: "Invitation",
		});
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

	it("says why a preview or a test was not made, for each notice", async () => {
		const screen = await render(RuleActionConfig, {
			field: "rules[0].config",
			plugin: "builtin:mail",
			fields,
			texts,
			config: {},
			protocols,
			label: "Invitation",
		});
		const notices: [string, string][] = [
			[
				"invalid-config",
				"The settings do not fit the action. Save the rules to see the problem.",
			],
			["not-found", "The protocol was not found."],
			["no-template", "This language has no complete template yet."],
			["queued", "The test mail is queued and will arrive shortly."],
			["no-address", "Your account has no email address for a test."],
		];
		for (const [notice, text] of notices) {
			call.mockResolvedValueOnce({ outcome: notice });
			await screen.getByRole("button", { name: "Preview" }).click();
			await expect.element(screen.getByText(text)).toBeVisible();
		}
	});

	it("says that a type without protocols has nothing to preview", async () => {
		const screen = await render(RuleActionConfig, {
			field: "rules[0].config",
			plugin: "builtin:mail",
			fields,
			texts,
			config: {},
			protocols: [],
			label: "Invitation",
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
		const screen = await render(RuleActionConfig, {
			field: "rules[0].config",
			plugin: "builtin:mail",
			fields,
			texts: {},
			config: {},
			protocols,
			label: "Invitation",
		});
		await expect.element(screen.getByLabelText("subject_label")).toBeVisible();
	});
});
