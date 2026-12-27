import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import "../../../app.css";
import { expectNoAxeViolations } from "../../../../tests/helpers/axe.ts";
import Provide from "../../../../tests/helpers/plugin-client/Provide.svelte";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import { ClientRuntime } from "../../../lib/plugin-runtime/client/runtime.ts";
import client from "./client.ts";
import PrinterAdmin from "./PrinterAdmin.svelte";

vi.mock("./i18n.gen.js", async () => {
	const { englishMessages } =
		await import("../../../../tests/helpers/plugin-samples.ts");
	const { default: messages } = await import("./messages/english.ts");
	const texts = Object.fromEntries(
		Object.entries(messages).map(([key, value]) => [
			key,
			typeof value === "string" ? value : value.message,
		]),
	);
	return englishMessages(texts);
});

beforeEach(() =>
	setContextProvider(() => ({ locale: "en", sources: [0], epoch: 0 })),
);
afterEach(() => setContextProvider(() => undefined));

const SETTINGS = {
	printers: [
		{
			id: "office",
			name: "Office",
			uri: "ipp://office.example/ipp/print",
			defaults: { sides: "two-sided-long-edge", copies: 1 },
			userOverridable: ["copies"],
		},
	],
	defaultPrinterId: "office",
	maxCopies: 10,
	transports: [],
};

/** The office printer behind a plugin's service, and what plugins offer. */
const SERVICE = {
	key: "example:cloud/api",
	label: "Print service",
	address: "Printer number",
	testable: true,
};
const behind = (
	transport: string,
	transports: { key: string; label: string; testable: boolean }[],
) => ({
	...SETTINGS,
	printers: [{ ...SETTINGS.printers[0]!, transport, uri: "42" }],
	transports,
});

type Options = {
	settings?: unknown;
	fail?: Record<string, Error>;
	summary?: unknown;
};

/** A fake server for the administration's actions. */
function fakeServer(options: Options) {
	const calls: { action: string; input: unknown }[] = [];
	const call = vi.fn(
		async (_plugin: string, action: string, input: unknown) => {
			calls.push({ action, input });
			if (options.fail && action in options.fail) throw options.fail[action];
			if (action === "printerSettings") return options.settings ?? SETTINGS;
			if (action === "testConnection") return options.summary;
			if (action === "testPage") return { jobId: "job-9" };
			return {};
		},
	);
	return { call, calls };
}

async function show(options: Options = {}) {
	const server = fakeServer(options);
	const runtime = new ClientRuntime(
		[
			{
				id: "builtin:printer",
				version: "0.1.0",
				manifest: { id: "builtin:printer", version: "0.1.0" } as never,
				entry: client as never,
			},
		] as never,
		server.call as never,
	);
	const screen = await render(Provide, {
		props: {
			runtime,
			scope: "builtin:printer",
			target: PrinterAdmin as never,
			props: {},
		},
	});
	await screen.getByRole("heading", { name: "Printers", level: 2 }).element();
	return { ...server, screen };
}

const SUMMARY = {
	state: "idle",
	reasons: [],
	formats: ["application/pdf"],
	sides: [],
	colorModes: [],
	media: [],
};

describe("PrinterAdmin", () => {
	it("shows the configured printers with their defaults, and the default printer", async () => {
		const { screen } = await show();
		const office = screen.getByRole("region", { name: "Office" });
		await expect
			.element(office.getByRole("textbox", { name: "IPP URI" }))
			.toHaveValue("ipp://office.example/ipp/print");
		await expect
			.element(office.getByRole("combobox", { name: "Sides" }))
			.toHaveValue("two-sided-long-edge");
		await expect
			.element(screen.getByRole("combobox", { name: "Default printer" }))
			.toHaveValue("office");
		await expect
			.element(screen.getByRole("spinbutton", { name: "Maximum copies" }))
			.toHaveValue(10);
	});

	it("tests a saved printer's connection and reports its formats", async () => {
		const { calls, screen } = await show({ summary: SUMMARY });
		await screen
			.getByRole("region", { name: "Office" })
			.getByRole("button", { name: "Test connection" })
			.click();
		await expect
			.element(screen.getByRole("status").first())
			.toHaveTextContent("Printer state: idle. Formats: application/pdf.");
		expect(calls).toContainEqual({
			action: "testConnection",
			input: { printerId: "office" },
		});
	});

	it("reports a printer that cannot be reached", async () => {
		const { screen } = await show({ summary: undefined });
		await screen
			.getByRole("region", { name: "Office" })
			.getByRole("button", { name: "Test connection" })
			.click();
		await expect
			.element(screen.getByText("The printer could not be reached."))
			.toBeVisible();
	});

	it("reports a failed test as unreachable", async () => {
		const { screen } = await show({ fail: { testConnection: new Error("x") } });
		await screen
			.getByRole("region", { name: "Office" })
			.getByRole("button", { name: "Test connection" })
			.click();
		await expect
			.element(screen.getByText("The printer could not be reached."))
			.toBeVisible();
	});

	it("queues a test page on a saved printer", async () => {
		const { calls, screen } = await show();
		await screen
			.getByRole("region", { name: "Office" })
			.getByRole("button", { name: "Print test page" })
			.click();
		await expect
			.element(screen.getByText("The test page is queued."))
			.toBeVisible();
		expect(calls).toContainEqual({
			action: "testPage",
			input: { printerId: "office" },
		});
	});

	it("reports a failed test page", async () => {
		const { screen } = await show({ fail: { testPage: new Error("x") } });
		await screen
			.getByRole("region", { name: "Office" })
			.getByRole("button", { name: "Print test page" })
			.click();
		await expect
			.element(screen.getByText("The test page could not be queued."))
			.toBeVisible();
	});

	it("adds a printer that can be tested only after it is saved, then saves all printers", async () => {
		const { calls, screen } = await show();
		await screen.getByRole("button", { name: "Add printer" }).click();
		const names = screen.getByRole("textbox", { name: "Name" });
		const uris = screen.getByRole("textbox", { name: "IPP URI" });
		await expect.element(names.nth(1)).toBeVisible();
		await names.nth(1).fill("Copy room");
		await uris.nth(1).fill("ipps://copy.example/ipp/print");
		await screen
			.getByRole("checkbox", { name: "Users may change the copies" })
			.nth(1)
			.click();
		await expect
			.element(screen.getByRole("button", { name: "Test connection" }).nth(1))
			.toBeDisabled();
		await screen.getByRole("button", { name: "Save printers" }).click();
		await expect
			.element(screen.getByRole("status").first())
			.toHaveTextContent("The printers are saved.");
		const save = calls.find((call) => call.action === "savePrinters");
		expect(save?.input).toMatchObject({
			printers: [
				{
					name: "Office",
					defaults: { sides: "two-sided-long-edge" },
					userOverridable: ["copies"],
				},
				{
					name: "Copy room",
					uri: "ipps://copy.example/ipp/print",
					defaults: { sides: "one-sided", colorMode: "color" },
					userOverridable: ["copies"],
				},
			],
			defaultPrinterId: "office",
			maxCopies: 10,
		});
		expect(
			(save?.input as { printers: { id: string }[] }).printers[1]!.id,
		).toMatch(/^p-[0-9a-f]{8}$/);
	});

	it("keeps a printer until its removal is confirmed", async () => {
		const { calls, screen } = await show();
		await screen
			.getByRole("region", { name: "Office" })
			.getByRole("button", { name: "Remove" })
			.click();
		await expect
			.element(screen.getByRole("dialog", { name: "Remove this printer?" }))
			.toBeVisible();
		await screen.getByRole("button", { name: "Cancel" }).click();
		await expect
			.element(screen.getByRole("region", { name: "Office" }))
			.toBeVisible();

		await screen
			.getByRole("region", { name: "Office" })
			.getByRole("button", { name: "Remove" })
			.click();
		await screen
			.getByRole("dialog", { name: "Remove this printer?" })
			.getByRole("button", { name: "Remove printer" })
			.click();
		await expect
			.element(screen.getByRole("region", { name: "Office" }))
			.not.toBeInTheDocument();
		await screen.getByRole("button", { name: "Save printers" }).click();
		expect(
			calls.find((call) => call.action === "savePrinters")?.input,
		).toMatchObject({
			printers: [],
		});
	});

	it("saves the sides, colour, default printer and copies limit as they are changed", async () => {
		const { calls, screen } = await show();
		const office = screen.getByRole("region", { name: "Office" });
		await office
			.getByRole("combobox", { name: "Sides" })
			.selectOptions("one-sided");
		await office
			.getByRole("combobox", { name: "Colour" })
			.selectOptions("monochrome");
		await screen
			.getByRole("combobox", { name: "Default printer" })
			.selectOptions("office");
		await screen.getByRole("spinbutton", { name: "Maximum copies" }).fill("5");
		await screen.getByRole("button", { name: "Save printers" }).click();
		expect(
			calls.find((call) => call.action === "savePrinters")?.input,
		).toMatchObject({
			printers: [
				{
					id: "office",
					defaults: { sides: "one-sided", colorMode: "monochrome" },
					userOverridable: ["copies"],
				},
			],
			defaultPrinterId: "office",
			maxCopies: 5,
		});
	});

	it("saves a printer without a sides choice, copies choice or default printer", async () => {
		const { calls, screen } = await show({
			settings: {
				transports: [],
				printers: [
					{
						id: "office",
						name: "Office",
						uri: "ipp://office.example/ipp/print",
						defaults: { copies: 1 },
						userOverridable: [],
					},
				],
				maxCopies: 10,
			},
		});
		await screen.getByRole("button", { name: "Save printers" }).click();
		const save = calls.find((call) => call.action === "savePrinters")?.input;
		expect(save).toMatchObject({
			printers: [
				{
					id: "office",
					defaults: { sides: "one-sided", colorMode: "color" },
					userOverridable: [],
				},
			],
			maxCopies: 10,
		});
		expect(save).not.toHaveProperty("defaultPrinterId");
	});

	it("shows the saved allowed groups and IPP attributes, and saves them as they are", async () => {
		const { calls, screen } = await show({
			settings: {
				transports: [],
				printers: [
					{
						id: "office",
						name: "Office",
						uri: "ipp://office.example/ipp/print",
						defaults: {
							copies: 1,
							rawIppAttributes: [{ name: "job-priority", value: "50" }],
						},
						userOverridable: [],
						allowedGroups: ["board", "staff"],
					},
				],
				defaultPrinterId: "office",
				maxCopies: 10,
			},
		});
		const office = screen.getByRole("region", { name: "Office" });
		await expect
			.element(office.getByRole("textbox", { name: "Allowed groups" }))
			.toHaveValue("board, staff");
		await expect
			.element(office.getByRole("textbox", { name: "Attribute name" }))
			.toHaveValue("job-priority");
		await expect
			.element(office.getByRole("textbox", { name: "Value" }))
			.toHaveValue("50");
		await screen.getByRole("button", { name: "Save printers" }).click();
		expect(
			calls.find((call) => call.action === "savePrinters")?.input,
		).toMatchObject({
			printers: [
				{
					id: "office",
					defaults: {
						rawIppAttributes: [{ name: "job-priority", value: "50" }],
					},
					allowedGroups: ["board", "staff"],
				},
			],
		});
	});

	it("adds, edits and removes IPP attributes, and saves only the named ones with their groups", async () => {
		const { calls, screen } = await show();
		const office = screen.getByRole("region", { name: "Office" });
		await office.getByRole("button", { name: "Add IPP attribute" }).click();
		await office.getByRole("button", { name: "Add IPP attribute" }).click();
		const names = office.getByRole("textbox", { name: "Attribute name" });
		const values = office.getByRole("textbox", { name: "Value" });
		await names.nth(0).fill("x-test-flag");
		await values.nth(0).fill("true");
		await names.nth(1).fill("  ");
		await values.nth(1).fill("ignored");
		await office.getByRole("button", { name: "Add IPP attribute" }).click();
		await office
			.getByRole("textbox", { name: "Attribute name" })
			.nth(2)
			.fill("job-priority");
		await office.getByRole("textbox", { name: "Value" }).nth(2).fill(" 50 ");
		await office
			.getByRole("button", { name: "Remove attribute" })
			.nth(1)
			.click();
		await office
			.getByRole("textbox", { name: "Allowed groups" })
			.fill("board, , staff ");
		await screen.getByRole("button", { name: "Save printers" }).click();
		expect(
			calls.find((call) => call.action === "savePrinters")?.input,
		).toMatchObject({
			printers: [
				{
					id: "office",
					defaults: {
						rawIppAttributes: [
							{ name: "x-test-flag", value: "true" },
							{ name: "job-priority", value: "50" },
						],
					},
					allowedGroups: ["board", "staff"],
				},
			],
		});
	});

	it("connects a printer through another plugin's service, with the address it asks for", async () => {
		const quiet = {
			key: "example:cloud/quiet",
			label: "Quiet service",
			testable: false,
		};
		const { calls, screen } = await show({
			settings: { ...SETTINGS, transports: [SERVICE, quiet] },
			summary: { ...SUMMARY, state: "warming up", formats: [] },
		});
		const connection = screen.getByRole("combobox", { name: "Connection" });
		await expect.element(connection).toHaveValue("");
		await connection.selectOptions("Quiet service");
		await expect
			.element(screen.getByRole("textbox", { name: "IPP URI" }))
			.not.toBeInTheDocument();
		await expect
			.element(screen.getByRole("button", { name: "Test connection" }))
			.not.toBeInTheDocument();
		await connection.selectOptions("Print service");
		await screen.getByRole("textbox", { name: "Printer number" }).fill("42");
		await expect
			.element(screen.getByRole("button", { name: "Add IPP attribute" }))
			.not.toBeInTheDocument();
		await screen.getByRole("button", { name: "Test connection" }).click();
		await expect
			.element(screen.getByText("Printer state: warming up."))
			.toBeVisible();
		await screen.getByRole("button", { name: "Save printers" }).click();
		await expect
			.element(screen.getByRole("status").first())
			.toHaveTextContent("The printers are saved.");
		expect(
			calls.find((call) => call.action === "savePrinters")?.input,
		).toMatchObject({
			printers: [{ id: "office", transport: SERVICE.key, uri: "42" }],
		});
	});

	it("keeps a connection whose plugin does not run until another one is chosen", async () => {
		const { screen } = await show({ settings: behind(SERVICE.key, []) });
		const connection = screen.getByRole("combobox", { name: "Connection" });
		await expect.element(connection).toHaveValue(SERVICE.key);
		await expect
			.element(
				screen.getByRole("option", {
					name: "example:cloud/api (its plugin is not running)",
				}),
			)
			.toBeInTheDocument();
		await expect
			.element(screen.getByRole("textbox", { name: "IPP URI" }))
			.not.toBeInTheDocument();
		await connection.selectOptions("IPP (network printer)");
		await expect
			.element(screen.getByRole("textbox", { name: "IPP URI" }))
			.toHaveValue("42");
		await expect.element(connection).not.toBeInTheDocument();
	});

	it("shows why the server refused the printers or a test page", async () => {
		const refused = (message: string) =>
			({ body: { code: "action-refused", message } }) as never;
		const { screen } = await show({
			settings: behind(SERVICE.key, [SERVICE]),
			fail: {
				savePrinters: refused("A printer needs an address."),
				testPage: refused("Printing is paused."),
			},
		});
		await screen.getByRole("button", { name: "Save printers" }).click();
		await expect
			.element(screen.getByRole("alert"))
			.toHaveTextContent("A printer needs an address.");
		await screen.getByRole("button", { name: "Print test page" }).click();
		await expect.element(screen.getByText("Printing is paused.")).toBeVisible();
		await expectNoAxeViolations(screen.container);
	});

	it("reports a save the server refuses", async () => {
		const { screen } = await show({ fail: { savePrinters: new Error("x") } });
		await screen.getByRole("button", { name: "Save printers" }).click();
		await expect
			.element(screen.getByRole("alert"))
			.toHaveTextContent("The printers could not be saved or loaded.");
	});

	it("names a saved printer that has no name by its identifier", async () => {
		const { screen } = await show({
			settings: {
				...SETTINGS,
				printers: [{ ...SETTINGS.printers[0], name: "" }],
			},
		});
		await expect
			.element(screen.getByRole("option", { name: "office", exact: true }))
			.toBeInTheDocument();
	});

	it("says so when no printer is configured", async () => {
		const { screen } = await show({
			settings: { printers: [], maxCopies: 10, transports: [] },
		});
		await expect
			.element(screen.getByText("No printer is configured yet."))
			.toBeVisible();
	});

	it("can be changed and saved only once the configuration has loaded", async () => {
		const settings = Promise.withResolvers<unknown>();
		const { screen } = await show({ settings: settings.promise });
		const controls = [
			screen.getByRole("button", { name: "Add printer" }),
			screen.getByRole("combobox", { name: "Default printer" }),
			screen.getByRole("spinbutton", { name: "Maximum copies" }),
			screen.getByRole("button", { name: "Save printers" }),
		];
		for (const control of controls)
			await expect.element(control).toBeDisabled();
		await expectNoAxeViolations(screen.container);

		settings.resolve(SETTINGS);
		for (const control of controls) await expect.element(control).toBeEnabled();
		await expect
			.element(screen.getByRole("region", { name: "Office" }))
			.toBeVisible();
	});

	it("reports a failure to load the configuration, and cannot overwrite it", async () => {
		const { screen } = await show({
			fail: { printerSettings: new Error("x") },
		});
		await expect
			.element(screen.getByRole("alert"))
			.toHaveTextContent("The printers could not be saved or loaded.");
		await expect
			.element(screen.getByRole("button", { name: "Add printer" }))
			.toBeDisabled();
		await expect
			.element(screen.getByRole("button", { name: "Save printers" }))
			.toBeDisabled();
		await expect
			.element(screen.getByText("No printer is configured yet."))
			.not.toBeInTheDocument();
	});

	it("has no accessibility violations", async () => {
		const { screen } = await show({ summary: SUMMARY });
		await expectNoAxeViolations(screen.container);
	});
});
