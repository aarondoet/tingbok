import { describe, expect, it, vi } from "vitest";
import { createRawSnippet } from "svelte";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import * as v from "valibot";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { perLanguage } from "../plugin/per-language.ts";
import { settingsFields } from "../runtime/settings-schema.ts";
import type { SettingWidgetProps } from "../plugin/context.ts";
import SettingsForm from "./SettingsForm.svelte";

useLocale("en");

const labels: Record<string, string> = {
	host: "Host",
	"host.help": "The SMTP host.",
	note: "Note",
	port: "Port",
	secure: "Secure",
	legacy: "Legacy",
	mode: "Mode",
	scope: "Scope",
	recipients: "Recipients",
	offsets: "Offsets",
	smtp: "SMTP",
	user: "User",
	password: "Password",
	rows: "Rows",
	label: "Label",
	token: "Token",
};

const schema = v.object({
	host: v.pipe(
		v.string(),
		v.minLength(1),
		v.title("host"),
		v.description("host.help"),
	),
	note: v.optional(
		v.pipe(v.string(), v.metadata({ widget: "textarea" }), v.title("note")),
	),
	port: v.optional(
		v.pipe(
			v.number(),
			v.integer(),
			v.minValue(1),
			v.maxValue(65535),
			v.title("port"),
		),
	),
	secure: v.pipe(
		v.boolean(),
		v.metadata({ widget: "switch" }),
		v.title("secure"),
	),
	legacy: v.pipe(
		v.boolean(),
		v.metadata({ widget: "checkbox" }),
		v.title("legacy"),
	),
	mode: v.pipe(v.picklist(["plain", "tls"]), v.title("mode")),
	scope: v.pipe(
		v.picklist(["a", "b"]),
		v.metadata({ widget: "radio" }),
		v.title("scope"),
	),
	recipients: v.pipe(v.array(v.string()), v.title("recipients")),
	offsets: v.pipe(v.array(v.number()), v.title("offsets")),
	smtp: v.pipe(
		v.object({
			user: v.pipe(v.string(), v.title("user")),
			password: v.optional(
				v.pipe(v.string(), v.metadata({ secret: true }), v.title("password")),
			),
		}),
		v.title("smtp"),
	),
	rows: v.pipe(
		v.array(v.object({ label: v.pipe(v.string(), v.title("label")) })),
		v.title("rows"),
	),
	token: v.optional(
		v.pipe(v.string(), v.metadata({ secret: true }), v.title("token")),
	),
});
const fields = settingsFields(schema);
const text = (key: string) => labels[key] ?? key;

const values = {
	host: "smtp.example",
	note: "Hello",
	secure: false,
	legacy: true,
	mode: "plain",
	scope: "a",
	recipients: ["a@example"],
	offsets: [1],
	smtp: { user: "ann" },
	rows: [{ label: "first" }],
};

async function form(props: Record<string, unknown> = {}) {
	const onsave = vi.fn();
	const screen = await render(SettingsForm, {
		fields,
		values,
		secrets: ["smtp.password"],
		text,
		onsave,
		...props,
	});
	return { screen, onsave };
}

const patchOf = (onsave: ReturnType<typeof vi.fn>) =>
	onsave.mock.calls.at(-1)?.[0] as Record<string, unknown>;

describe("SettingsForm", () => {
	it("renders every kind with its label and help text, accessible in both themes", async () => {
		const { screen } = await form();
		await expect
			.element(screen.getByLabelText("Host"))
			.toHaveValue("smtp.example");
		await expect.element(screen.getByText("The SMTP host.")).toBeVisible();
		await expect.element(screen.getByLabelText("Note")).toHaveValue("Hello");
		await expect
			.element(screen.getByLabelText("Port"))
			.toHaveAttribute("type", "number");
		await expect
			.element(screen.getByRole("switch", { name: "Secure" }))
			.not.toBeChecked();
		const legacy = screen
			.getByRole("checkbox", { name: "Legacy" })
			.element() as HTMLInputElement;
		expect(legacy.checked, legacy.outerHTML).toBe(true);
		await expect.element(screen.getByLabelText("Mode")).toHaveValue("plain");
		await expect
			.element(screen.getByRole("radio", { name: "a" }))
			.toBeChecked();
		await expect
			.element(screen.getByRole("group", { name: "SMTP" }))
			.toBeVisible();
		await expect
			.element(
				screen.getByText(
					"A value is stored. Leave the field empty to keep it.",
				),
			)
			.toBeVisible();
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("leaves a custom setting to the plugin's own panel", async () => {
		const onsave = vi.fn();
		const screen = await render(SettingsForm, {
			fields: settingsFields(
				v.object({
					note: v.optional(v.pipe(v.string(), v.title("note"))),
					rules: v.pipe(v.array(v.string()), v.metadata({ custom: true })),
				}),
			),
			values: { rules: ["kept"] },
			secrets: [],
			text: (key: string) => labels[key] ?? key,
			onsave,
		});
		expect(screen.container.textContent).not.toContain("rules");
		expect(screen.container.querySelectorAll("input")).toHaveLength(1);
		await screen.getByRole("button", { name: "Save settings" }).click();
		expect(onsave).toHaveBeenCalledWith({ note: null });
	});

	it("renders embedded without a form or a save button, and still reports its draft", async () => {
		const onchange = vi.fn();
		const { screen } = await form({ embedded: true, onchange });
		expect(screen.container.querySelector("form")).toBeNull();
		expect(
			screen.getByRole("button", { name: "Save settings" }).query(),
		).toBeNull();
		await screen.getByLabelText("Host").fill("relay.example");
		await expect
			.poll(() => onchange.mock.calls.at(-1)?.[0] as Record<string, unknown>)
			.toMatchObject({ host: "relay.example" });
	});

	it("reports the draft to onchange after every change, before any save", async () => {
		const onchange = vi.fn();
		const { screen, onsave } = await form({ onchange });
		await screen.getByLabelText("Host").fill("mail.example");
		await expect
			.poll(() => onchange.mock.calls.at(-1)?.[0] as Record<string, unknown>)
			.toMatchObject({ host: "mail.example" });
		expect(onsave).not.toHaveBeenCalled();
	});

	it("sends the changed values as a patch", async () => {
		const { screen, onsave } = await form();
		await screen.getByLabelText("Host").fill("mail.example");
		await screen.getByLabelText("Port").fill("2525");
		await screen.getByRole("switch", { name: "Secure" }).click();
		await screen.getByLabelText("Mode").selectOptions("tls");
		await screen.getByRole("button", { name: "Save settings" }).click();
		expect(onsave).toHaveBeenCalledTimes(1);
		expect(patchOf(onsave)).toEqual({
			host: "mail.example",
			note: "Hello",
			port: 2525,
			secure: true,
			legacy: true,
			mode: "tls",
			scope: "a",
			recipients: ["a@example"],
			offsets: [1],
			smtp: { user: "ann" },
			rows: [{ label: "first" }],
		});
	});

	it("sends an emptied optional value as null and a required text as an empty string", async () => {
		const { screen, onsave } = await form();
		await screen.getByLabelText("Note").fill("");
		await screen.getByLabelText("Host").fill("");
		await screen.getByLabelText("Mode").selectOptions("");
		await screen.getByRole("button", { name: "Save settings" }).click();
		expect(patchOf(onsave)).toMatchObject({ note: null, host: "", mode: null });
	});

	it("keeps a blank secret out of the patch", async () => {
		const { screen, onsave } = await form();
		await screen.getByRole("button", { name: "Save settings" }).click();
		expect(patchOf(onsave).smtp).toEqual({ user: "ann" });
	});

	it("sends a typed secret", async () => {
		const { screen, onsave } = await form();
		await screen.getByLabelText("Password").fill("new-secret");
		await screen.getByRole("button", { name: "Save settings" }).click();
		expect(patchOf(onsave).smtp).toEqual({
			user: "ann",
			password: "new-secret",
		});
	});

	it("keeps a stored optional secret when its clear is cancelled", async () => {
		const { screen, onsave } = await form({
			secrets: ["token", "smtp.password"],
			values: { ...values, token: undefined },
		});
		await screen.getByRole("button", { name: "Clear value" }).last().click();
		const dialog = screen.getByRole("dialog", {
			name: "Clear the stored value of Token?",
		});
		await expect.element(dialog).toBeVisible();
		await dialog.getByRole("button", { name: "Cancel" }).click();
		await screen.getByRole("button", { name: "Save settings" }).click();
		expect(patchOf(onsave)).not.toHaveProperty("token");
	});

	it("clears a stored optional secret after the confirmation, sending null", async () => {
		const { screen, onsave } = await form({ secrets: ["token"] });
		await screen.getByRole("button", { name: "Clear value" }).click();
		await screen
			.getByRole("dialog", { name: "Clear the stored value of Token?" })
			.getByRole("button", { name: "Clear value" })
			.click();
		await expect
			.element(screen.getByText("The stored value is removed when you save."))
			.toBeVisible();
		await screen.getByRole("button", { name: "Save settings" }).click();
		expect(patchOf(onsave)).toMatchObject({ token: null });
	});

	it("adds and removes list entries and rows", async () => {
		const { screen, onsave } = await form();
		const recipients = screen.getByRole("group", { name: "Recipients" });
		await recipients.getByRole("button", { name: "Add entry" }).click();
		await recipients.getByRole("textbox").last().fill("b@example");
		await recipients.getByRole("button", { name: "Remove entry 1" }).click();
		await screen.getByRole("button", { name: "Add entry" }).last().click();
		await screen.getByRole("button", { name: "Save settings" }).click();
		expect(patchOf(onsave)).toMatchObject({
			recipients: ["b@example"],
			rows: [{ label: "first" }, { label: "" }],
		});
	});

	it("changes a checkbox and a radio group, and sends a number list entry", async () => {
		const { screen, onsave } = await form();
		await screen.getByRole("checkbox", { name: "Legacy" }).click();
		await screen.getByRole("radio", { name: "b" }).click();
		const offsets = screen.getByRole("group", { name: "Offsets" });
		await offsets.getByRole("button", { name: "Add entry" }).click();
		await offsets.getByRole("spinbutton").last().fill("5");
		await screen.getByRole("button", { name: "Save settings" }).click();
		expect(patchOf(onsave)).toMatchObject({
			legacy: false,
			scope: "b",
			offsets: [1, 5],
		});
	});

	it("removes a row", async () => {
		const { screen, onsave } = await form();
		await screen
			.getByRole("group", { name: "Entry 1" })
			.getByRole("button", { name: "Remove entry 1" })
			.click();
		await screen.getByRole("button", { name: "Save settings" }).click();
		expect(patchOf(onsave).rows).toEqual([]);
	});

	it("sends a typed value for a secret that was cleared", async () => {
		const { screen, onsave } = await form({ secrets: ["token"] });
		await screen.getByRole("button", { name: "Clear value" }).click();
		await screen
			.getByRole("dialog", { name: "Clear the stored value of Token?" })
			.getByRole("button", { name: "Clear value" })
			.click();
		await screen.getByLabelText("Token").fill("fresh");
		await screen.getByRole("button", { name: "Save settings" }).click();
		expect(patchOf(onsave)).toMatchObject({ token: "fresh" });
	});

	it("starts blank when nothing is stored, and shows keys when no text resolver is given", async () => {
		const plain = settingsFields(
			v.object({
				plain: v.optional(v.string()),
				titled: v.pipe(
					v.string(),
					v.title("titled.label"),
					v.description("titled.help"),
				),
				ratio: v.pipe(v.number(), v.minValue(0)),
				note: v.optional(
					v.pipe(v.string(), v.metadata({ widget: "textarea" })),
				),
				offsets: v.array(v.number()),
				group: v.object({ inner: v.optional(v.string()) }),
				rows: v.array(v.object({ label: v.optional(v.string()) })),
				empty: v.picklist([] as string[]),
				blank: v.object({}),
				noChoice: v.pipe(
					v.picklist([] as string[]),
					v.metadata({ widget: "radio" }),
				),
			}),
		);
		const onsave = vi.fn();
		const screen = await render(SettingsForm, {
			fields: plain,
			values: {},
			secrets: [],
			onsave,
		});
		await expect.element(screen.getByLabelText("plain")).toHaveValue("");
		await expect.element(screen.getByText("titled.help")).toBeVisible();
		await expect
			.element(screen.getByLabelText("ratio"))
			.toHaveAttribute("step", "any");
		await expect.element(screen.getByLabelText("note")).toHaveValue("");
		await screen.getByRole("button", { name: "Save settings" }).click();
		expect(patchOf(onsave)).toEqual({
			plain: null,
			titled: "",
			ratio: null,
			note: null,
			offsets: [],
			group: { inner: null },
			rows: [],
			empty: null,
			blank: {},
			noChoice: null,
		});
	});

	it("keeps the choices of a select when the form is rendered again", async () => {
		const { screen } = await form();
		await screen.rerender({ fields: settingsFields(schema) });
		await expect.element(screen.getByLabelText("Mode")).toHaveValue("plain");
		const options = screen
			.getByLabelText("Mode")
			.element()
			.querySelectorAll("option");
		expect(options).toHaveLength(3);
	});

	it("shows that the server rejected a value, without the server's English text", async () => {
		const { screen } = await form({
			issues: [{ path: "host", message: "Invalid email" }],
		});
		await expect
			.element(screen.getByText("This value is not valid."))
			.toBeVisible();
		await expect
			.element(screen.getByText("Invalid email"))
			.not.toBeInTheDocument();
	});

	it("closes the clear dialog with the keyboard", async () => {
		const { screen } = await form({ secrets: ["token"] });
		await screen.getByRole("button", { name: "Clear value" }).click();
		await userEvent.keyboard("{Escape}");
		await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
	});
});

describe("SettingsForm with a custom widget", () => {
	const groupFields = settingsFields(
		v.object({
			group: v.optional(
				v.pipe(
					v.string(),
					v.metadata({ widget: "people-group" }),
					v.title("group"),
				),
			),
		}),
	);
	const widget = createRawSnippet<[string, SettingWidgetProps]>(
		(name, props) => ({
			render: () =>
				`<button type="button" data-widget="${name().length}">${props().label}: ${props().value}</button>`,
			setup: (element) => {
				(element as HTMLElement).onclick = () => props().onchange("g-7");
			},
		}),
	);

	it("renders the host's control for a field with that widget and stores what it reports", async () => {
		const onsave = vi.fn();
		const screen = await render(SettingsForm, {
			fields: groupFields,
			values: { group: "g-1" },
			secrets: [],
			text: (key: string) => (key === "group" ? "Group" : key),
			widgets: ["people-group"],
			widget,
			onsave,
		});
		await screen.getByRole("button", { name: "Group: g-1" }).click();
		await screen.getByRole("button", { name: "Save settings" }).click();
		expect(onsave.mock.calls.at(-1)?.[0]).toEqual({ group: "g-7" });
	});

	it("shows a plain text field when no control is provided for the widget, or no value is stored", async () => {
		const screen = await render(SettingsForm, {
			fields: groupFields,
			values: {},
			secrets: [],
			text: (key: string) => (key === "group" ? "Group" : key),
			widget,
			onsave: vi.fn(),
		});
		await expect.element(screen.getByLabelText("Group")).toBeVisible();
		const empty = await render(SettingsForm, {
			fields: groupFields,
			values: {},
			secrets: [],
			text: (key: string) => (key === "group" ? "Group" : key),
			widgets: ["people-group"],
			widget,
			onsave: vi.fn(),
		});
		await expect
			.element(empty.getByRole("button", { name: "Group:" }))
			.toBeVisible();
	});
});

describe("SettingsForm with a value per language", () => {
	const fields = settingsFields(
		v.object({
			greeting: v.pipe(
				v.optional(perLanguage(v.string()), {}),
				v.title("greeting"),
				v.description("greeting.help"),
			),
			templates: perLanguage(
				v.object({
					subject: v.pipe(v.optional(v.string()), v.title("subject")),
					scope: v.optional(
						v.pipe(
							v.picklist(["a", "b"]),
							v.metadata({ widget: "radio" }),
							v.title("scope"),
						),
					),
					rows: v.array(v.object({ note: v.optional(v.string()) })),
				}),
			),
			more: v.object({ name: perLanguage(v.string()) }),
			lines: v.array(v.object({ name: perLanguage(v.string()) })),
		}),
	);
	const texts: Record<string, string> = {
		greeting: "Greeting",
		"greeting.help": "Above every mail.",
		subject: "Subject",
		scope: "Scope",
	};
	const languages = [
		{ tag: "en", label: "English" },
		{ tag: "pt-BR", label: "Portuguese (Brazil)" },
	];
	const open = async (values: Record<string, unknown>) => {
		const onsave = vi.fn();
		const onchange = vi.fn();
		const screen = await render(SettingsForm, {
			fields,
			values,
			secrets: [],
			languages,
			text: (key: string) => texts[key] ?? key,
			issues: [{ path: "templates.en.subject", message: "too long" }],
			onsave,
			onchange,
		});
		return {
			screen,
			onchange,
			saved: async () => {
				await screen.getByRole("button", { name: "Save settings" }).click();
				return onsave.mock.lastCall![0] as Record<string, unknown>;
			},
		};
	};

	it("shows the value for every language, and sends those that are filled in", async () => {
		const { screen, saved, onchange } = await open({});
		const greeting = screen.getByRole("group", { name: "Greeting" });
		await expect.element(greeting.getByText("Above every mail.")).toBeVisible();
		await greeting.getByLabelText("Portuguese (Brazil)").fill("Olá");
		const english = screen
			.getByRole("group", { name: "templates" })
			.getByRole("group", { name: "English" });
		await expect
			.element(english.getByText("This value is not valid."))
			.toBeVisible();
		await english.getByLabelText("Subject").fill("Minutes");
		await expect
			.poll(() => onchange.mock.lastCall![0])
			.toEqual({
				greeting: { "pt-BR": "Olá" },
				templates: { en: { subject: "Minutes", rows: [] } },
				more: { name: {} },
				lines: [],
			});
		expect(await saved()).toEqual({
			greeting: { "pt-BR": "Olá" },
			templates: { en: { subject: "Minutes", rows: [] } },
			more: { name: {} },
			lines: [],
		});
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("chooses for one language without changing the others", async () => {
		const { screen, saved } = await open({
			templates: { "pt-BR": { subject: "Ata", scope: "a" } },
		});
		const templates = screen.getByRole("group", { name: "templates" });
		await templates
			.getByRole("group", { name: "English" })
			.getByRole("radio", { name: "b" })
			.click();
		expect((await saved()).templates).toEqual({
			en: { scope: "b", rows: [] },
			"pt-BR": { subject: "Ata", scope: "a", rows: [] },
		});
	});

	it("keeps the stored value of a language the instance no longer has, until it is emptied", async () => {
		const { screen, saved } = await open({
			greeting: { fr: "Bonjour", it: "" },
			lines: [{ name: { fr: "Bureau" } }],
		});
		const greeting = screen.getByRole("group", { name: "Greeting" });
		await expect
			.element(greeting.getByLabelText("italiano"))
			.not.toBeInTheDocument();
		const french = greeting.getByLabelText("français");
		await expect.element(french).toHaveValue("Bonjour");
		expect(await saved()).toMatchObject({
			greeting: { fr: "Bonjour" },
			lines: [{ name: { fr: "Bureau" } }],
		});
		await french.fill("");
		await expect.element(french).toBeVisible();
		expect((await saved()).greeting).toEqual({});
	});

	it("leaves a blank optional value out of a row, which is stored as a whole", async () => {
		const { screen, saved } = await open({
			templates: { en: { subject: "Minutes", rows: [{ note: "x" }] } },
		});
		await screen.getByLabelText("note").fill("");
		expect((await saved()).templates).toEqual({
			en: { subject: "Minutes", rows: [{}] },
		});
	});
});

describe("SettingsForm with unset and off values", () => {
	const own = settingsFields(
		v.object({
			enabled: v.optional(
				v.pipe(v.boolean(), v.metadata({ inherit: true }), v.title("secure")),
			),
			offsets: v.optional(
				v.pipe(
					v.array(v.number()),
					v.metadata({ inherit: true }),
					v.title("offsets"),
				),
			),
			repeat: v.optional(v.nullable(v.pipe(v.number(), v.title("port"))), 7),
		}),
	);
	const render_ = async (stored: Record<string, unknown>) => {
		const onsave = vi.fn();
		const screen = await render(SettingsForm, {
			fields: own,
			values: stored,
			secrets: [],
			text,
			onsave,
		});
		const save = () =>
			screen.getByRole("button", { name: "Save settings" }).click();
		return { screen, onsave, save };
	};

	it("sends nothing set as null, and takes a value chosen", async () => {
		const { screen, onsave, save } = await render_({});
		await expect.element(screen.getByLabelText("Secure")).toHaveValue("");
		await expect
			.element(screen.getByRole("button", { name: "Add entry" }))
			.not.toBeInTheDocument();
		await save();
		expect(patchOf(onsave)).toEqual({
			enabled: null,
			offsets: null,
			repeat: null,
		});
		await screen.getByLabelText("Secure").selectOptions("false");
		await screen.getByRole("checkbox", { name: "Own value: Offsets" }).click();
		await screen.getByRole("button", { name: "Add entry" }).click();
		await screen.getByLabelText("Offsets").fill("2");
		await screen.getByLabelText("Port").fill("3");
		await save();
		expect(patchOf(onsave)).toEqual({
			enabled: false,
			offsets: [2],
			repeat: 3,
		});
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("goes back to unset", async () => {
		const { screen, onsave, save } = await render_({
			enabled: true,
			offsets: [],
		});
		await screen.getByLabelText("Secure").selectOptions("");
		await screen.getByRole("checkbox", { name: "Own value: Offsets" }).click();
		await save();
		expect(patchOf(onsave)).toMatchObject({ enabled: null, offsets: null });
	});

	it("switches a nullable number off and on again", async () => {
		const { screen, onsave, save } = await render_({ repeat: null });
		const off = screen.getByRole("checkbox", { name: "Switched off: Port" });
		await expect.element(off).toBeChecked();
		await expect
			.element(screen.getByLabelText("Port", { exact: true }))
			.not.toBeInTheDocument();
		await save();
		expect(patchOf(onsave)).toMatchObject({ repeat: "off" });
		await off.click();
		await save();
		expect(patchOf(onsave)).toMatchObject({ repeat: null });
		await off.click();
		await save();
		expect(patchOf(onsave)).toMatchObject({ repeat: "off" });
	});
});

describe("SettingsForm with a time of day", () => {
	it("renders a time input and sends what it holds", async () => {
		const onsave = vi.fn();
		const screen = await render(SettingsForm, {
			fields: settingsFields(
				v.object({
					at: v.pipe(
						v.string(),
						v.metadata({ widget: "time" }),
						v.title("note"),
					),
				}),
			),
			values: { at: "08:00" },
			secrets: [],
			text,
			onsave,
		});
		await expect
			.element(screen.getByLabelText("Note"))
			.toHaveAttribute("type", "time");
		await screen.getByLabelText("Note").fill("17:30");
		await screen.getByRole("button", { name: "Save settings" }).click();
		expect(patchOf(onsave)).toEqual({ at: "17:30" });
		await expectNoAxeViolationsInBothThemes(screen.container);
	});
});
