import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import "../../../app.css";
import { expectNoAxeViolations } from "../../../../tests/helpers/axe.ts";
import Provide from "../../../../tests/helpers/plugin-client/Provide.svelte";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import { ClientRuntime } from "../../../lib/plugin-runtime/client/runtime.ts";
import client from "./client.ts";
import PrintDialog from "./PrintDialog.svelte";

vi.mock("./i18n.gen.js", async () => {
	const { englishMessages } =
		await import("../../../../tests/helpers/plugin-samples.ts");
	const { default: messages } = await import("./messages/english.ts");
	// A message is a text, or an object with the text and a note for translators.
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

const PRINTERS = [
	{ id: "office", name: "Office", isDefault: false },
	{ id: "copy-room", name: "Copy room", isDefault: true },
];

/** A fake server that answers the printer actions; `fail` names actions that refuse. */
function fakeServer(
	printers: unknown[] = PRINTERS,
	fail: Record<string, Error> = {},
) {
	const calls: { action: string; input: unknown }[] = [];
	const call = vi.fn(
		async (_plugin: string, action: string, input: unknown) => {
			calls.push({ action, input });
			if (action in fail) throw fail[action];
			if (action === "printers") return printers;
			return { jobId: "job-1" };
		},
	);
	return { call, calls };
}

function runtimeWith(call: ReturnType<typeof fakeServer>["call"]) {
	const printer = {
		id: "builtin:printer",
		version: "0.1.0",
		manifest: { id: "builtin:printer", version: "0.1.0" } as never,
		entry: client as never,
	};
	return new ClientRuntime([printer] as never, call as never);
}

async function show(
	options: {
		printers?: unknown[];
		fail?: Record<string, Error>;
		hasInternal?: boolean;
		onclose?: () => void;
	} = {},
) {
	const server = fakeServer(options.printers, options.fail);
	const screen = await render(Provide, {
		props: {
			runtime: runtimeWith(server.call),
			scope: "builtin:printer",
			target: PrintDialog as never,
			props: {
				protocolId: "proto-1",
				hasInternal: options.hasInternal ?? false,
				onclose: options.onclose ?? (() => undefined),
			},
		},
	});
	await screen.getByRole("dialog", { name: "Print" }).element();
	return { ...server, screen };
}

describe("PrintDialog", () => {
	it("chooses the default printer and queues the job with the chosen options", async () => {
		const { calls, screen } = await show();
		await expect
			.element(screen.getByRole("combobox", { name: "Printer" }))
			.toHaveValue("copy-room");
		await screen.getByRole("spinbutton", { name: "Copies" }).fill("3");
		await screen.getByRole("radio", { name: "Two-sided, long edge" }).click();
		await screen.getByRole("radio", { name: "Black and white" }).click();
		await screen.getByRole("button", { name: "Print", exact: true }).click();
		await expect
			.element(screen.getByText("The job is queued.").first())
			.toBeVisible();
		expect(calls.at(-1)).toEqual({
			action: "print",
			input: {
				protocolId: "proto-1",
				printerId: "copy-room",
				version: "public",
				options: {
					copies: 3,
					sides: "two-sided-long-edge",
					colorMode: "monochrome",
				},
			},
		});
	});

	it("offers the internal version only when the protocol has one", async () => {
		const { calls, screen } = await show({ hasInternal: true });
		await screen.getByRole("radio", { name: "Internal" }).click();
		await screen.getByRole("button", { name: "Print", exact: true }).click();
		await expect
			.element(screen.getByText("The job is queued.").first())
			.toBeVisible();
		expect(calls.at(-1)?.input).toMatchObject({ version: "internal" });
	});

	it("hides the version choice for a protocol without an internal version", async () => {
		const { screen } = await show();
		await expect
			.element(screen.getByRole("radio", { name: "Public" }))
			.not.toBeInTheDocument();
	});

	it("says so when no printer is configured, and cannot print", async () => {
		const { screen } = await show({ printers: [] });
		await expect
			.element(screen.getByText("No printer is configured.").first())
			.toBeVisible();
		await expect
			.element(screen.getByRole("button", { name: "Print", exact: true }))
			.toBeDisabled();
	});

	it("shows why the server refused the job", async () => {
		const { screen } = await show({
			fail: {
				print: {
					body: { code: "action-refused", message: "Out of paper." },
				} as never,
			},
		});
		await screen.getByRole("button", { name: "Print", exact: true }).click();
		await expect
			.element(screen.getByRole("alert"))
			.toHaveTextContent("Out of paper.");
	});

	it("says that the job is not queued after any other failure", async () => {
		const { screen } = await show({ fail: { print: new Error("lost") } });
		await screen.getByRole("button", { name: "Print", exact: true }).click();
		await expect
			.element(screen.getByRole("alert"))
			.toHaveTextContent("The job could not be queued.");
	});

	it("lets each printer, sides, colour and version choice be picked", async () => {
		const { calls, screen } = await show({ hasInternal: true });
		await screen.getByRole("radio", { name: "Two-sided, short edge" }).click();
		await screen.getByRole("radio", { name: "One-sided" }).click();
		await screen.getByRole("radio", { name: "Black and white" }).click();
		await screen.getByRole("radio", { name: "Colour" }).click();
		await screen.getByRole("radio", { name: "Internal" }).click();
		await screen.getByRole("radio", { name: "Public" }).click();
		await screen
			.getByRole("combobox", { name: "Printer" })
			.selectOptions("office");
		await screen.getByRole("button", { name: "Print", exact: true }).click();
		expect(calls.at(-1)).toEqual({
			action: "print",
			input: {
				protocolId: "proto-1",
				printerId: "office",
				version: "public",
				options: { copies: 1, sides: "one-sided", colorMode: "color" },
			},
		});
	});

	it("selects the first printer when none is the default", async () => {
		const { screen } = await show({
			printers: [
				{ id: "office", name: "Office", isDefault: false },
				{ id: "copy-room", name: "Copy room", isDefault: false },
			],
		});
		await expect
			.element(screen.getByRole("combobox", { name: "Printer" }))
			.toHaveValue("office");
	});

	it("reports a failure to load the printers", async () => {
		const { screen } = await show({ fail: { printers: new Error("down") } });
		await expect
			.element(screen.getByText("No printer is configured.").first())
			.toBeVisible();
	});

	it("closes when cancelled", async () => {
		const onclose = vi.fn();
		const { screen } = await show({ onclose });
		await screen.getByRole("button", { name: "Cancel" }).click();
		expect(onclose).toHaveBeenCalled();
	});

	it("has no accessibility violations", async () => {
		const { screen } = await show({ hasInternal: true });
		await expectNoAxeViolations(screen.container);
	});
});
