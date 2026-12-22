import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import "../../../app.css";
import { expectNoAxeViolations } from "../../../../tests/helpers/axe.ts";
import Provide from "../../../../tests/helpers/plugin-client/Provide.svelte";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import { ClientRuntime } from "../../../lib/plugin-runtime/client/runtime.ts";
import client from "./client.ts";
import MailAdmin from "./MailAdmin.svelte";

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

const DELIVERY = {
	id: "d-1",
	kind: "publish",
	state: "queued",
	to: "board@example.org",
	subject: "Minutes: Board meeting",
	attempts: 0,
	createdAt: "2026-01-05T10:00:00Z",
	retryable: false,
};

type Options = {
	deliveries?: unknown[];
	fail?: Record<string, Error>;
	retryOutcome?: "queued" | "not-retryable" | "not-found";
};

/** A fake server for the administration's actions. */
function fakeServer(options: Options) {
	const calls: { action: string; input: unknown }[] = [];
	const call = vi.fn(
		async (_plugin: string, action: string, input: unknown) => {
			calls.push({ action, input });
			if (options.fail && action in options.fail) throw options.fail[action];
			if (action === "deliveries") return options.deliveries ?? [];
			if (action === "retry")
				return { outcome: options.retryOutcome ?? "queued" };
			if (action === "testMail")
				return { deliveryId: "d-test", state: "queued" };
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
				id: "builtin:mail",
				version: "0.1.0",
				manifest: { id: "builtin:mail", version: "0.1.0" } as never,
				entry: client as never,
			},
		] as never,
		server.call as never,
	);
	const screen = await render(Provide, {
		props: {
			runtime,
			scope: "builtin:mail",
			target: MailAdmin as never,
			props: {},
		},
	});
	await screen
		.getByRole("heading", { name: "Mail delivery log", level: 2 })
		.element();
	return { ...server, screen };
}

describe("MailAdmin", () => {
	it("says so when no mail has been logged", async () => {
		const { screen } = await show({ deliveries: [] });
		await expect
			.element(screen.getByText("No mail has been queued yet."))
			.toBeVisible();
	});

	it("lists each delivery with its status, the reason it was not sent, and its attempts", async () => {
		const { calls, screen } = await show({
			deliveries: [
				{ ...DELIVERY, id: "d-1", state: "sent", attempts: 1 },
				{
					...DELIVERY,
					id: "d-2",
					to: "gap@example.org",
					state: "omitted",
					lastError: "archived",
				},
				{
					...DELIVERY,
					id: "d-3",
					to: "stuck@example.org",
					state: "failed",
					attempts: 5,
					lastError: "connection refused",
					retryable: true,
				},
			],
		});
		const table = screen.getByRole("table", { name: "Mail delivery log" });
		// The row's text, once it is rendered: the matchers of the browser layer compare whole strings only.
		const rowOf = async (address: string) =>
			(
				(await table.getByRole("row", { name: new RegExp(address) }).element())
					.textContent ?? ""
			).replace(/\s+/g, " ");
		expect(await rowOf("board@example")).toMatch(/ Sent 1 /);
		expect(await rowOf("gap@example")).toMatch(
			/Not sent .*The person or people group is archived\./,
		);
		expect(await rowOf("stuck@example")).toMatch(
			/Failed connection refused 5 /,
		);
		expect(calls).toContainEqual({
			action: "deliveries",
			input: { limit: 100 },
		});
	});

	it("offers a retry only for a failed mail with its body, and queues it again", async () => {
		const { calls, screen } = await show({
			deliveries: [
				{ ...DELIVERY, id: "d-3", state: "failed", retryable: true },
			],
		});
		await screen.getByRole("button", { name: "Retry" }).click();
		await expect
			.element(screen.getByRole("status"))
			.toHaveTextContent("The mail is queued again.");
		expect(calls).toContainEqual({
			action: "retry",
			input: { deliveryId: "d-3" },
		});
	});

	it("shows no retry button for a sent mail", async () => {
		const { screen } = await show({ deliveries: [DELIVERY] });
		await expect
			.element(screen.getByRole("button", { name: "Retry" }))
			.not.toBeInTheDocument();
	});

	it("reports a log that cannot be loaded", async () => {
		const { screen } = await show({ fail: { deliveries: new Error("down") } });
		await expect
			.element(screen.getByRole("alert"))
			.toHaveTextContent("The delivery log could not be loaded.");
	});

	it("reports a retry that fails", async () => {
		const { screen } = await show({
			deliveries: [{ ...DELIVERY, state: "failed", retryable: true }],
			fail: { retry: new Error("refused") },
		});
		await screen.getByRole("button", { name: "Retry" }).click();
		await expect
			.element(screen.getByRole("alert"))
			.toHaveTextContent("The delivery log could not be loaded.");
	});

	it("sends a test mail to the address entered and reports that it is queued", async () => {
		const { calls, screen } = await show();
		await screen
			.getByRole("textbox", { name: "Recipient address" })
			.fill("admin@example.org");
		await screen.getByRole("button", { name: "Send test mail" }).click();
		await expect
			.element(screen.getByRole("status"))
			.toHaveTextContent("The test mail is queued.");
		expect(calls).toContainEqual({
			action: "testMail",
			input: { to: "admin@example.org" },
		});
	});

	it("reports a test mail the server refuses", async () => {
		const { screen } = await show({ fail: { testMail: new Error("refused") } });
		await screen
			.getByRole("textbox", { name: "Recipient address" })
			.fill("admin@example.org");
		await screen.getByRole("button", { name: "Send test mail" }).click();
		await expect
			.element(screen.getByRole("alert"))
			.toHaveTextContent("The test mail could not be queued.");
	});

	it("says nothing when the server does not retry the mail", async () => {
		const { calls, screen } = await show({
			deliveries: [
				{ ...DELIVERY, id: "d-3", state: "failed", retryable: true },
			],
			retryOutcome: "not-retryable",
		});
		await screen.getByRole("button", { name: "Retry" }).click();
		// The log is loaded again after the retry, and no notice is shown.
		await vi.waitFor(() =>
			expect(calls.filter((call) => call.action === "deliveries")).toHaveLength(
				2,
			),
		);
		expect(screen.container.querySelector('[role="status"]')).toBeNull();
	});

	it("has no accessibility violations", async () => {
		const { screen } = await show({ deliveries: [DELIVERY] });
		await expectNoAxeViolations(screen.container);
	});
});
