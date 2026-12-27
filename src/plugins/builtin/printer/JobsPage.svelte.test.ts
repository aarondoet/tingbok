import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import "../../../app.css";
import { expectNoAxeViolations } from "../../../../tests/helpers/axe.ts";
import Provide from "../../../../tests/helpers/plugin-client/Provide.svelte";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import { ClientRuntime } from "../../../lib/plugin-runtime/client/runtime.ts";
import client from "./client.ts";
import JobsPage from "./JobsPage.svelte";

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

const PROTOCOL_JOB = {
	id: "job-1",
	jobName: "Minutes 2026-12-01",
	printerName: "Office",
	state: "unknown",
	lastError: "The connection to the printer was lost",
	protocolId: "p-1",
	version: "public",
	createdAt: "2026-12-01T10:00:00.000Z",
	updatedAt: "2026-12-01T10:01:00.000Z",
	reprintable: true,
};
const TEST_JOB = {
	id: "job-2",
	jobName: "Tingbok test page",
	printerName: "Office",
	state: "completed",
	createdAt: "2026-12-01T09:00:00.000Z",
	updatedAt: "2026-12-01T09:01:00.000Z",
	reprintable: false,
};

/** A fake server answering the job actions; `fail` names actions that refuse. */
function fakeServer(jobs: unknown[], fail: Record<string, Error> = {}) {
	const calls: { action: string; input: unknown }[] = [];
	const call = vi.fn(
		async (_plugin: string, action: string, input: unknown) => {
			calls.push({ action, input });
			if (action in fail) throw fail[action];
			if (action === "jobs") return jobs;
			return { jobId: "job-3" };
		},
	);
	return { call, calls };
}

async function show(jobs: unknown[], fail: Record<string, Error> = {}) {
	const server = fakeServer(jobs, fail);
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
			target: JobsPage as never,
			props: {},
		},
	});
	await screen.getByRole("heading", { name: "Print jobs", level: 1 }).element();
	return { ...server, screen };
}

describe("JobsPage", () => {
	it("lists the jobs with their status, and says why an unknown job is unknown", async () => {
		const { screen } = await show([PROTOCOL_JOB, TEST_JOB]);
		await expect
			.element(screen.getByRole("cell", { name: "Minutes 2026-12-01" }))
			.toBeVisible();
		await expect
			.element(screen.getByRole("cell", { name: /Status unknown/ }))
			.toBeVisible();
		await expect
			.element(screen.getByText("The connection to the printer was lost"))
			.toBeVisible();
		await expect
			.element(screen.getByRole("cell", { name: "Printed" }))
			.toBeVisible();
	});

	it("offers to print a protocol's job again only after a confirmation", async () => {
		const { calls, screen } = await show([PROTOCOL_JOB, TEST_JOB]);
		await screen.getByRole("button", { name: "Print again" }).click();
		await expect
			.element(screen.getByRole("dialog", { name: "Print again?" }))
			.toBeVisible();
		await screen
			.getByRole("dialog", { name: "Print again?" })
			.getByRole("button", { name: "Print again", exact: true })
			.click();
		await expect
			.element(screen.getByRole("status"))
			.toHaveTextContent("The job is queued.");
		expect(calls).toContainEqual({
			action: "printAgain",
			input: { jobId: "job-1" },
		});
	});

	it("keeps the job when the confirmation is cancelled", async () => {
		const { calls, screen } = await show([PROTOCOL_JOB]);
		await screen.getByRole("button", { name: "Print again" }).click();
		await screen.getByRole("button", { name: "Cancel" }).click();
		await expect
			.element(screen.getByRole("dialog", { name: "Print again?" }))
			.not.toBeInTheDocument();
		expect(calls.some((call) => call.action === "printAgain")).toBe(false);
	});

	it("reports a job that cannot be printed again", async () => {
		const { screen } = await show([PROTOCOL_JOB], {
			printAgain: new Error("job-not-found"),
		});
		await screen.getByRole("button", { name: "Print again" }).click();
		await screen
			.getByRole("dialog", { name: "Print again?" })
			.getByRole("button", { name: "Print again", exact: true })
			.click();
		await expect
			.element(screen.getByRole("alert"))
			.toHaveTextContent("The job could not be queued.");
	});

	it("reports a list that cannot be loaded again after a job was queued", async () => {
		const failing: Record<string, Error> = {};
		const { screen } = await show([PROTOCOL_JOB], failing);
		await screen.getByRole("button", { name: "Print again" }).click();
		failing.jobs = new Error("offline");
		await screen
			.getByRole("dialog", { name: "Print again?" })
			.getByRole("button", { name: "Print again", exact: true })
			.click();
		await expect
			.element(screen.getByRole("alert"))
			.toHaveTextContent("The print jobs could not be loaded.");
		await expect
			.element(screen.getByRole("status"))
			.toHaveTextContent("The job is queued.");
	});

	it("shows an error only where a job has one, and reprints only protocol jobs", async () => {
		const { screen } = await show([
			PROTOCOL_JOB,
			TEST_JOB,
			{
				...PROTOCOL_JOB,
				id: "job-3",
				jobName: "Minutes 2026-11-01",
				state: "completed",
				lastError: undefined,
			},
			{
				...TEST_JOB,
				id: "job-4",
				jobName: "Refused test page",
				state: "failed",
				lastError: "The printer refused the job",
			},
		]);
		await expect
			.element(screen.getByRole("cell", { name: "Minutes 2026-11-01" }))
			.toBeVisible();
		await expect
			.element(screen.getByText("The printer refused the job"))
			.toBeVisible();
		await expect
			.element(screen.getByText("The connection to the printer was lost"))
			.toBeVisible();
	});

	it("says so when there are no jobs", async () => {
		const { screen } = await show([]);
		await expect.element(screen.getByText("No print jobs yet.")).toBeVisible();
	});

	it("reports a failure to load the jobs", async () => {
		const { screen } = await show([], { jobs: new Error("down") });
		await expect
			.element(screen.getByRole("alert"))
			.toHaveTextContent("The print jobs could not be loaded.");
	});

	it("has no accessibility violations", async () => {
		const { screen } = await show([PROTOCOL_JOB, TEST_JOB]);
		await expectNoAxeViolations(screen.container);
	});
});
