/* What other plugins do with the printer: connect printers, print a PDF of their own, change or refuse a job. */
import {
	definePlugin,
	HookAbort,
	type PluginId,
	type ServerContext,
} from "@tingbok/plugin-sdk";
import {
	createTestHost,
	databaseFromEnv,
	type FakePrinter,
	startFakePrinter,
	type TestHost,
} from "@tingbok/plugin-sdk/testing";
import { eq } from "drizzle-orm";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import en from "./messages/english.ts";
import { printJob } from "./schema.ts";
import type { PrintBeforeQueue, PrintTransport } from "./types.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_printer_", Object.keys(en)),
);

const PRINTER = "builtin:printer" as PluginId;
const CLOUD = "example:cloud" as PluginId;
const ADA = { kind: "user", id: "u-ada" } as const;
const GRACE = { kind: "user", id: "u-grace" } as const;
const SYSTEM = { kind: "system" } as const;
const PDF = new TextEncoder().encode("%PDF-1.7 card");
const { m: texts } = sampleMessages("plugin_example_cloud_", [
	"title",
	"description",
	"service",
	"number",
	"paused",
]);

const send = vi.fn<PrintTransport["send"]>();
const status = vi.fn<NonNullable<PrintTransport["status"]>>();
const test = vi.fn<NonNullable<PrintTransport["test"]>>();
const beforeQueue =
	vi.fn<(job: PrintBeforeQueue) => Partial<PrintBeforeQueue> | undefined>();
const ended = vi.fn();

const database = await useTestDatabase();
let host: TestHost;
let office: FakePrinter;
let cloud: ServerContext;

const printerOf = (id: string, transport: string | undefined, uri: string) => ({
	id,
	name: id,
	uri,
	...(transport === undefined ? {} : { transport }),
	defaults: {},
	userOverridable: [],
});
const settings = () => ({
	printers: [
		printerOf("office", undefined, office.uri),
		printerOf("cloud", `${CLOUD}/api`, "42"),
		printerOf("quiet", `${CLOUD}/quiet`, ""),
		printerOf("gone", "example:gone/api", "7"),
	],
	defaultPrinterId: "cloud",
	maxCopies: 5,
});

beforeAll(async () => {
	office = await startFakePrinter();
	host = await createTestHost({
		database: databaseFromEnv(database.env),
		settings: { [PRINTER]: settings() },
		users: ["ada", "grace"].map((name) => ({
			id: `u-${name}`,
			name,
			email: `${name}@example.org`,
			locale: "en",
		})),
		protocols: [{ id: "p-1", publicText: "Minutes", internalText: "" }],
		plugins: [
			{
				manifest: (await import("./manifest.ts")).default,
				server: (await import("./server.ts")).default as never,
				migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
			},
			{
				manifest: definePlugin({
					id: "example:cloud",
					version: "1.0.0",
					apiVersion: "^0.0.0",
					title: texts.title as never,
					description: texts.description as never,
					dependencies: { required: { "builtin:printer": "*" } },
				}),
				server: {
					actions: {},
					setup: (ctx: ServerContext) => {
						cloud = ctx;
						const printer = ctx.plugins.get("builtin:printer")!;
						printer.registerTransport({
							id: "api",
							label: texts.service as never,
							address: texts.number as never,
							send,
							status,
							test,
						});
						printer.registerTransport({
							id: "quiet",
							label: texts.service as never,
							send,
						});
						ctx.hooks.before("builtin:printer/job.before-queue", beforeQueue);
						ctx.hooks.after("builtin:printer/job.completed", ended);
						ctx.hooks.after("builtin:printer/job.failed", ended);
					},
				} as never,
			},
		],
	});
	expect([...host.failures]).toEqual([]);
});
afterAll(async () => {
	await host?.close();
	await office?.stop();
});
afterEach(() => vi.resetAllMocks());

const act = async <T = unknown>(
	name: string,
	input: object,
	actor: { kind: "user" | "system"; id?: string } = ADA,
) =>
	(await host
		.action(PRINTER, name)!
		.def.handler(
			input as never,
			{ db: host.db(PRINTER), actor } as never,
		)) as T;
/** The printer's exports, as the cloud plugin gets them. */
const printer = () => cloud.plugins.get("builtin:printer")!;
const rowOf = async (jobId: string) =>
	(
		await host.db(PRINTER).select().from(printJob).where(eq(printJob.id, jobId))
	)[0]!;
const card = (printerId = "cloud") =>
	host.as(ADA, () =>
		printer().printPdf({ document: PDF, name: "Card", printerId }),
	);

it("prints any PDF through the service that connects the printer, and follows the job there", async () => {
	const jobId = await card();
	expect(beforeQueue.mock.calls[0]![0]).toMatchObject({
		sender: CLOUD,
		printerId: "cloud",
		requestedBy: "u-ada",
		jobName: "Card",
	});
	send.mockResolvedValue({ state: "printing", handle: "job/7" });
	await host.runJob(PRINTER, "submit", { jobId });
	expect(send).toHaveBeenCalledExactlyOnceWith({
		jobId,
		address: "42",
		jobName: "Card",
		requestedBy: "u-ada",
		options: expect.objectContaining({ copies: 1 }),
		document: expect.objectContaining({ length: PDF.length }),
	});
	expect(await rowOf(jobId)).toMatchObject({
		state: "submitted",
		transport: `${CLOUD}/api`,
		handle: "job/7",
		printerJobId: null,
	});
	status.mockResolvedValueOnce("printing").mockResolvedValueOnce("completed");
	await host.runJob(PRINTER, "poll", { jobId });
	expect(status).toHaveBeenCalledWith({
		jobId,
		address: "42",
		requestedBy: "u-ada",
		handle: "job/7",
	});
	expect((await rowOf(jobId)).state).toBe("submitted");
	await host.runJob(PRINTER, "poll", { jobId });
	expect((await rowOf(jobId)).state).toBe("completed");
	await host.deliverEvents();
	expect(ended).toHaveBeenCalledWith(
		{ jobId, state: "completed" },
		{ id: expect.any(String) },
	);
});

it("lets only a PDF be printed, and lists such a job without offering to print it again", async () => {
	await expect(
		host.as(ADA, () =>
			printer().printPdf({
				document: new TextEncoder().encode("<html>"),
				name: "Page",
			}),
		),
	).rejects.toThrow("not a PDF");
	const jobId = await card();
	const jobs = await act<{ id: string; reprintable: boolean }[]>("jobs", {});
	expect(jobs.find(({ id }) => id === jobId)).toMatchObject({
		jobName: "Card",
		reprintable: false,
	});
	await expect(
		host.as({ kind: "anonymous" }, () =>
			printer().printPdf({ document: PDF, name: "Card" }),
		),
	).rejects.toThrow("signed-in user");
});

it("fails a job the service refuses, and says why to whoever asked for it and to the system", async () => {
	const jobId = await card();
	expect(await host.as(ADA, () => printer().jobStatus(jobId))).toEqual({
		state: "queued",
	});
	send.mockResolvedValue({ state: "refused", reason: "No credit left" });
	await host.runJob(PRINTER, "submit", { jobId });
	const failed = { state: "failed", error: "No credit left" };
	const statusFor = (actor: Parameters<TestHost["as"]>[0]) =>
		host.as(actor, () => printer().jobStatus(jobId));
	expect(await statusFor(ADA)).toEqual(failed);
	expect(await statusFor(SYSTEM)).toEqual(failed);
	expect(await statusFor(GRACE)).toBeUndefined();
	expect(await statusFor({ kind: "anonymous" })).toBeUndefined();
	expect(
		await host.as(SYSTEM, () => printer().jobStatus("nowhere")),
	).toBeUndefined();
});

it("sends a job again only when nothing reached the service", async () => {
	const waiting = await card();
	send.mockResolvedValueOnce({ state: "unreachable", reason: "Offline" });
	await expect(
		host.runJob(PRINTER, "submit", { jobId: waiting }),
	).rejects.toThrow("Offline");
	expect(await host.as(ADA, () => printer().jobStatus(waiting))).toEqual({
		state: "queued",
		error: "Offline",
	});
	const lost = await card();
	send.mockRejectedValueOnce(new Error("Connection reset"));
	await host.runJob(PRINTER, "submit", { jobId: lost });
	expect(await rowOf(lost)).toMatchObject({
		state: "unknown",
		lastError: "Connection reset",
	});
});

it("ends a job at once when the service cannot be asked later", async () => {
	const jobId = await card("quiet");
	send.mockResolvedValue({ state: "completed" });
	await host.runJob(PRINTER, "submit", { jobId });
	expect(await rowOf(jobId)).toMatchObject({
		state: "completed",
		handle: null,
	});
});

it("keeps a printer from being used while the plugin that connects it does not run", async () => {
	expect(
		(await host.as(ADA, () => printer().listPrinters())).map(({ id }) => id),
	).toEqual(["office", "cloud", "quiet"]);
	await expect(card("gone")).rejects.toThrow("printer_unknown");
	// A job that was queued before waits, and is never sent another way.
	const jobId = await card();
	await host
		.db(PRINTER)
		.update(printJob)
		.set({ transport: "example:gone/api" })
		.where(eq(printJob.id, jobId));
	await expect(host.runJob(PRINTER, "submit", { jobId })).rejects.toThrow(
		"not running",
	);
	expect(send).not.toHaveBeenCalled();
	await host
		.db(PRINTER)
		.update(printJob)
		.set({ state: "submitted", handle: "job/8" })
		.where(eq(printJob.id, jobId));
	await host.runJob(PRINTER, "poll", { jobId });
	expect((await rowOf(jobId)).state).toBe("submitted");
});

it("prints for nobody at system level", async () => {
	const jobId = await host.as(SYSTEM, () =>
		printer().printDocument({
			source: { protocolId: "p-1" },
			printerId: "office",
		}),
	);
	const row = await rowOf(jobId);
	expect(row).toMatchObject({ requestedBy: null, protocolId: "p-1" });
	await host.runJob(PRINTER, "submit", { jobId });
	expect(office.jobs().at(-1)).toMatchObject({ user: "tingbok" });
	await host.runJob(PRINTER, "poll", { jobId });
	const viaCloud = await host.as(SYSTEM, () =>
		printer().printPdf({ document: PDF, name: "Report" }),
	);
	send.mockResolvedValue({ state: "printing", handle: "job/9" });
	await host.runJob(PRINTER, "submit", { jobId: viaCloud });
	expect(send.mock.calls[0]![0]).not.toHaveProperty("requestedBy");
	await host.runJob(PRINTER, "poll", { jobId: viaCloud });
	expect(status.mock.calls.at(-1)![0]).not.toHaveProperty("requestedBy");
});

it("shows each new job to other plugins, which change its name, options and document", async () => {
	const stamped = new TextEncoder().encode("%PDF-1.7 stamped");
	beforeQueue.mockImplementation((job) => ({
		jobName: `${job.jobName} (stamped)`,
		options: { ...job.options, colorMode: "monochrome" },
		document: stamped,
		// What a job is printed on, and for whom, is not theirs to change.
		printerId: "quiet",
		requestedBy: "u-grace",
	}));
	const { jobId } = await act<{ jobId: string }>("print", {
		protocolId: "p-1",
		printerId: "office",
	});
	expect(beforeQueue.mock.calls[0]![0]).toMatchObject({
		sender: PRINTER,
		protocolId: "p-1",
		version: "public",
	});
	expect(await rowOf(jobId)).toMatchObject({
		jobName: expect.stringContaining("(stamped)"),
		options: { colorMode: "monochrome" },
		printerId: "office",
		requestedBy: "u-ada",
	});
	await host.runJob(PRINTER, "submit", { jobId });
	expect(office.jobs().at(-1)!.document).toEqual(stamped);
});

it("refuses a job with the reason of another plugin, and queues nothing", async () => {
	const count = async () =>
		(await host.db(PRINTER).select().from(printJob)).length;
	const before = await count();
	beforeQueue.mockImplementation(() => {
		throw new HookAbort(texts.paused as never);
	});
	for (const print of [
		() => act("print", { protocolId: "p-1", printerId: "office" }),
		() => act("testPage", { printerId: "office" }),
		() => card(),
	]) {
		await expect(print()).rejects.toMatchObject({
			name: "ActionAbort",
			reason: texts.paused,
		});
	}
	// A plugin that breaks the document is at fault, which is no reason for the user.
	beforeQueue.mockImplementation(() => ({ document: new Uint8Array([1]) }));
	await expect(card()).rejects.not.toMatchObject({ name: "ActionAbort" });
	beforeQueue.mockImplementation(() => {
		throw new Error("crashed");
	});
	await expect(card()).rejects.not.toMatchObject({ name: "ActionAbort" });
	expect(await count()).toBe(before);
});

it("offers the connections to the administrator and tests a printer through them", async () => {
	expect(await act("printerSettings", {})).toMatchObject({
		transports: [
			{ key: `${CLOUD}/api`, address: expect.any(String), testable: true },
			{ key: `${CLOUD}/quiet`, testable: false },
		],
	});
	const tested = (printerId: string) => act("testConnection", { printerId });
	test.mockResolvedValueOnce("ready");
	expect(await tested("cloud")).toMatchObject({ state: "ready", formats: [] });
	expect(test).toHaveBeenCalledWith("42");
	test.mockRejectedValueOnce(new Error("offline"));
	expect(await tested("cloud")).toBeUndefined();
	expect(await tested("quiet")).toBeUndefined();
});

it("saves a printer only with a connection that exists and the address it asks for", async () => {
	const save = (...printers: ReturnType<typeof printerOf>[]) =>
		act("savePrinters", { printers });
	try {
		await expect(
			save(printerOf("new", "example:gone/api", "7")),
		).rejects.toThrow("transport_unknown");
		await expect(save(printerOf("cloud", `${CLOUD}/api`, ""))).rejects.toThrow(
			"address_missing",
		);
		// The printer of a plugin that is off stays, so that the others can be saved.
		await expect(
			save(
				printerOf("gone", "example:gone/api", "7"),
				printerOf("quiet", `${CLOUD}/quiet`, ""),
			),
		).resolves.toEqual({});
	} finally {
		await act("savePrinters", settings());
	}
});
