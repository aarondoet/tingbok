import type { PluginId } from "@tingbok/plugin-sdk";
import {
	createTestHost,
	databaseFromEnv,
	type TestHost,
} from "@tingbok/plugin-sdk/testing";
import { eq } from "drizzle-orm";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
	type FakePrinter,
	startFakePrinter,
} from "@tingbok/plugin-sdk/testing";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import en from "./messages/english.ts";
import { JOB_STATE } from "./ipp.ts";
import { printJob } from "./schema.ts";
import type { PrinterExports } from "./types.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_printer_", Object.keys(en)),
);

const PRINTER = "builtin:printer" as PluginId;
const ADA = { kind: "user", id: "u-ada" } as const;
const GRACE = { kind: "user", id: "u-grace" } as const;
const database = await useTestDatabase();

let host: TestHost;
let office: FakePrinter;

/** The printer settings: an office printer whose users may choose copies only. */
function settingsFor(uri: string, extra: { id: string; uri: string }[] = []) {
	return {
		printers: [
			{
				id: "office",
				name: "Office",
				uri,
				defaults: { sides: "two-sided-long-edge" },
				userOverridable: ["copies"],
			},
			...extra.map((printer) => ({
				id: printer.id,
				name: printer.id,
				uri: printer.uri,
				defaults: {},
				userOverridable: [],
			})),
		],
		defaultPrinterId: "office",
		maxCopies: 5,
	};
}

beforeAll(async () => {
	office = await startFakePrinter();
	const manifest = (await import("./manifest.ts")).default;
	const server = (await import("./server.ts")).default;
	host = await createTestHost({
		plugins: [
			{
				manifest,
				server: server as never,
				migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
			},
		],
		database: databaseFromEnv(database.env),
		settings: { [PRINTER]: settingsFor(office.uri) },
		users: [
			{
				id: "u-ada",
				name: "Ada Lovelace",
				email: "ada@example.org",
				locale: "en",
			},
			{
				id: "u-grace",
				name: "Grace Hopper",
				email: "grace@example.org",
				locale: "en",
			},
		],
		userGroups: { "u-ada": ["board"] },
		protocols: [
			{
				id: "p-1",
				publicText: "Public minutes",
				internalText: "Internal minutes",
			},
		],
	});
});

afterAll(async () => {
	await host?.close();
	await office?.stop();
});

type Actor = { kind: "user" | "system" | "token" | "anonymous"; id?: string };

/** Runs an action of the plugin with the actor, as the host calls it (the handler does its own writes). */
async function act<T = unknown>(
	name: string,
	input: Record<string, unknown>,
	actor: Actor = ADA,
): Promise<T> {
	const action = host.action(PRINTER, name);
	if (action === undefined) throw new Error(`no action ${name}`);
	return (await action.def.handler(
		input as never,
		{
			db: host.db(PRINTER),
			actor,
		} as never,
	)) as T;
}

/** The row of a job. */
async function rowOf(jobId: string) {
	const [row] = await host
		.db(PRINTER)
		.select()
		.from(printJob)
		.where(eq(printJob.id, jobId))
		.limit(1);
	return row;
}

/** The names of the events the plugin's outbox holds (its own events, recorded in its transaction). */
async function outboxNames(): Promise<string[]> {
	const rows = await host.admin<{ name: string }[]>`
		SELECT name FROM plugin_builtin_printer._outbox ORDER BY id`;
	return rows.map((row) => row.name);
}

/** Runs the queue's work for a job: its send, then its polls, as far as the test needs. */
async function submitJob(jobId: string): Promise<void> {
	await host.deliverEvents();
	await host.runJob(PRINTER, "submit", { jobId });
}

describe("printing a protocol", () => {
	it("queues the job in its transaction, then sends the PDF with the requested attributes", async () => {
		// Only copies are user-overridable here: the monochrome choice is dropped, the printer default applies.
		const { jobId } = await act<{ jobId: string }>("print", {
			protocolId: "p-1",
			options: { copies: 2, colorMode: "monochrome" },
		});
		const queued = await rowOf(jobId);
		expect(queued).toMatchObject({
			state: "queued",
			protocolId: "p-1",
			version: "public",
			printerId: "office",
			requestedBy: "u-ada",
		});
		expect(queued.fileKey).toBe(`print/${jobId}.pdf`);

		const before = office.jobs().length;
		await submitJob(jobId);

		const sent = office.jobs().slice(before);
		expect(sent).toHaveLength(1);
		expect(sent[0]).toMatchObject({
			format: "application/pdf",
			user: "u-ada",
		});
		expect(sent[0]!.attributes).toMatchObject({
			copies: 2,
			sides: "two-sided-long-edge",
			"print-color-mode": "color",
			media: "iso_a4_210x297mm",
		});
		expect(new TextDecoder().decode(sent[0]!.document)).toContain(
			"%PDF-fake public p-1",
		);
		const submitted = await rowOf(jobId);
		expect(submitted).toMatchObject({
			state: "submitted",
			printerJobId: sent[0]!.id,
			attempts: 1,
		});
		expect(host.enqueued.map((job) => job.name)).toContain(`${PRINTER}/poll`);
	});

	it("follows the printer until the job completes, then records the event and drops the document", async () => {
		const { jobId } = await act<{ jobId: string }>("print", {
			protocolId: "p-1",
		});
		await submitJob(jobId);
		// The fake keeps a job processing until the test says otherwise.
		office.setJobState(office.jobs().at(-1)!.id, JOB_STATE.completed);
		await host.runJob(PRINTER, "poll", { jobId });
		const done = await rowOf(jobId);
		expect(done.state).toBe("completed");
		expect(done.fileKey).toBeNull();
		expect(await outboxNames()).toContain(`${PRINTER}/job.completed`);
	});

	it("gives a printer's refusal as failed, with no poll", async () => {
		office.setMode("reject");
		try {
			const { jobId } = await act<{ jobId: string }>("print", {
				protocolId: "p-1",
			});
			await submitJob(jobId);
			const row = await rowOf(jobId);
			expect(row.state).toBe("failed");
			expect(row.lastError).toContain("refused");
			expect(await outboxNames()).toContain(`${PRINTER}/job.failed`);
		} finally {
			office.setMode("ok");
		}
	});

	it("ends a connection lost after sending in unknown, and sends nothing again", async () => {
		office.setMode("drop");
		try {
			const { jobId } = await act<{ jobId: string }>("print", {
				protocolId: "p-1",
			});
			await submitJob(jobId);
			expect((await rowOf(jobId)).state).toBe("unknown");
			const sends = office.requests();
			await host.runJob(PRINTER, "submit", { jobId });
			await host.runJob(PRINTER, "poll", { jobId });
			expect(office.requests()).toBe(sends);
		} finally {
			office.setMode("ok");
		}
	});

	it("keeps a job queued after a send that never reached the printer, and fails it at the last attempt", async () => {
		const gone = await startFakePrinter();
		const deadUri = gone.uri;
		await gone.stop();
		await act("savePrinters", {
			printers: [
				...settingsFor(office.uri, [{ id: "gone", uri: deadUri }]).printers,
			],
			defaultPrinterId: "office",
		});
		const { jobId } = await act<{ jobId: string }>("print", {
			protocolId: "p-1",
			printerId: "gone",
		});
		await host.deliverEvents();
		for (let attempt = 1; attempt < 6; attempt += 1) {
			await expect(host.runJob(PRINTER, "submit", { jobId })).rejects.toThrow();
			expect(await rowOf(jobId)).toMatchObject({
				state: "queued",
				attempts: attempt,
			});
		}
		await host.runJob(PRINTER, "submit", { jobId });
		expect(await rowOf(jobId)).toMatchObject({
			state: "failed",
			attempts: 6,
		});
		await act("savePrinters", settingsFor(office.uri));
	});

	it("rejects a printer the instance does not have and an internal version for a reader without it", async () => {
		await expect(
			act("print", { protocolId: "p-1", printerId: "nowhere" }),
		).rejects.toThrow("printer_unknown");
		await expect(
			act("print", { protocolId: "p-1", version: "internal" }),
		).rejects.toThrow();
	});

	it("refuses a print for somebody without an account", async () => {
		for (const kind of ["anonymous", "token", "user"] as const) {
			await expect(
				act("print", { protocolId: "p-1" }, { kind }),
			).rejects.toThrow("signed-in user");
		}
	});

	it("reports a missing protocol", async () => {
		await expect(act("print", { protocolId: "nope" })).rejects.toThrow(
			"protocol_missing",
		);
	});
});

describe("jobs of a user", () => {
	it("lists the user's jobs with their state, and reprints a protocol job for its owner only", async () => {
		const { jobId } = await act<{ jobId: string }>("print", {
			protocolId: "p-1",
		});
		const list = await act<{ id: string; reprintable: boolean }[]>("jobs", {});
		expect(list.map((job) => job.id)).toContain(jobId);
		expect(list.find((job) => job.id === jobId)?.reprintable).toBe(true);
		expect(await act("jobs", {}, GRACE)).toEqual([]);

		await expect(act("printAgain", { jobId }, GRACE)).rejects.toThrow(
			"job-not-found",
		);
		const again = await act<{ jobId: string }>("printAgain", { jobId });
		expect(again.jobId).not.toBe(jobId);
		expect(await rowOf(again.jobId)).toMatchObject({
			protocolId: "p-1",
			state: "queued",
		});
	});

	it("does not reprint a job that is not a protocol's", async () => {
		const { jobId } = await act<{ jobId: string }>("testPage", {
			printerId: "office",
		});
		await expect(act("printAgain", { jobId })).rejects.toThrow("job-not-found");
		const list = await act<{ id: string; reprintable: boolean }[]>("jobs", {});
		expect(list.find((job) => job.id === jobId)?.reprintable).toBe(false);
	});
});

describe("administration", () => {
	it("lists the printers without their addresses, and marks the default", async () => {
		const printers = await act<{ id: string; isDefault: boolean }[]>(
			"printers",
			{},
		);
		expect(printers.map((printer) => printer.id)).toEqual(["office"]);
		expect(printers[0]).toMatchObject({ isDefault: true });
		expect(printers[0]).not.toHaveProperty("uri");
	});

	it("answers the jobs navigation link for a user who may print, and not for a visitor", async () => {
		const predicate = host
			.availabilityPredicates()
			.find((entry) => entry.key === "builtin:printer/jobs");
		expect(predicate).toBeDefined();
		expect(await predicate!.predicate(ADA)).toBe(true);
		expect(await predicate!.predicate({ kind: "anonymous" } as const)).toBe(
			false,
		);
	});

	it("tests a printer's connection and reports its attributes", async () => {
		const summary = await act<{ state: string; formats: string[] } | undefined>(
			"testConnection",
			{ printerId: "office" },
			{ kind: "user", id: "u-ada" },
		);
		expect(summary?.state).toBe("idle");
		expect(summary?.formats).toContain("application/pdf");
	});

	it("reports a printer that cannot be reached as no summary", async () => {
		const gone = await startFakePrinter();
		const deadUri = gone.uri;
		await gone.stop();
		await act("savePrinters", {
			...settingsFor(office.uri, [{ id: "gone", uri: deadUri }]),
		});
		expect(await act("testConnection", { printerId: "gone" })).toBeUndefined();
		await act("savePrinters", settingsFor(office.uri));
	});

	it("prints a test page that names its printer", async () => {
		const { jobId } = await act<{ jobId: string }>("testPage", {
			printerId: "office",
		});
		const before = office.jobs().length;
		await submitJob(jobId);
		const sent = office.jobs().slice(before);
		expect(sent).toHaveLength(1);
		expect(sent[0]!.name).toBe("plugin_builtin_printer_test_page_title");
		const text = new TextDecoder().decode(sent[0]!.document);
		expect(text.startsWith("%PDF-1.4")).toBe(true);
		expect(text).toContain("plugin_builtin_printer_test_page_printer");
	});

	it("gives the administrator the full configuration, addresses included", async () => {
		const settings = await act<{
			printers: { id: string; uri: string }[];
			defaultPrinterId?: string;
			maxCopies: number;
		}>("printerSettings", {}, { kind: "user", id: "u-ada" });
		expect(settings.printers[0]).toMatchObject({
			id: "office",
			uri: office.uri,
		});
		expect(settings.defaultPrinterId).toBe("office");
		expect(settings.maxCopies).toBe(5);
	});

	it("saves the printers and rejects duplicate ids and an unknown default", async () => {
		await expect(
			act("savePrinters", {
				printers: [
					...settingsFor(office.uri).printers,
					...settingsFor(office.uri).printers,
				],
				defaultPrinterId: "office",
			}),
		).rejects.toThrow("printer-duplicate");
		await expect(
			act("savePrinters", {
				...settingsFor(office.uri),
				defaultPrinterId: "missing",
			}),
		).rejects.toThrow("printer_unknown");
		await act("savePrinters", {
			...settingsFor(office.uri, [{ id: "second", uri: office.uri }]),
		});
		const printers = await act<{ id: string }[]>("printers", {});
		expect(printers.map((printer) => printer.id)).toEqual(["office", "second"]);
	});
});

describe("other callers and options", () => {
	it("lists nothing for an actor without an id, and prints a test page without a requester", async () => {
		expect(await act("jobs", {}, { kind: "anonymous" })).toEqual([]);
		const { jobId } = await act<{ jobId: string }>(
			"testPage",
			{ printerId: "office" },
			{ kind: "system" },
		);
		expect(await rowOf(jobId)).toMatchObject({ requestedBy: null });
		// The test page runs to its final state without a protocol: its event carries none.
		await submitJob(jobId);
		office.setJobState(office.jobs().at(-1)!.id, JOB_STATE.completed);
		await host.runJob(PRINTER, "poll", { jobId });
		expect(await rowOf(jobId)).toMatchObject({ state: "completed" });
		expect(await outboxNames()).toContain(`${PRINTER}/job.completed`);
	});

	it("keeps the block a job printed, when it is printed again", async () => {
		const { jobId } = await act<{ jobId: string }>("print", {
			protocolId: "p-1",
			blockRef: "b-1",
		});
		expect(await rowOf(jobId)).toMatchObject({ blockRef: "b-1" });
		const again = await act<{ jobId: string }>("printAgain", { jobId });
		expect(await rowOf(again.jobId)).toMatchObject({
			protocolId: "p-1",
			blockRef: "b-1",
		});
	});

	it("saves the printers without a default or a copies limit", async () => {
		await act("savePrinters", { printers: settingsFor(office.uri).printers });
		const printers = await act<{ id: string }[]>("printers", {});
		expect(printers.map((printer) => printer.id)).toContain("office");
		await act("savePrinters", settingsFor(office.uri));
	});
});

describe("the printers a user's groups allow, and the library API", () => {
	/** The office printer, and a board room that only the board may print on. */
	const withBoardRoom = () => ({
		printers: [
			...settingsFor(office.uri).printers,
			{
				id: "board",
				name: "Board room",
				uri: office.uri,
				defaults: {},
				userOverridable: [],
				allowedGroups: ["board"],
			},
		],
		defaultPrinterId: "office",
		maxCopies: 5,
	});

	it("lists and chooses only the printers the user's groups allow", async () => {
		await act("savePrinters", withBoardRoom());
		try {
			expect(await act("printers", {}, ADA)).toEqual([
				{ id: "office", name: "Office", isDefault: true },
				{ id: "board", name: "Board room", isDefault: false },
			]);
			expect(await act("printers", {}, GRACE)).toEqual([
				{ id: "office", name: "Office", isDefault: true },
			]);
			await expect(
				act("print", { protocolId: "p-1", printerId: "board" }, GRACE),
			).rejects.toThrow("printer_unknown");
		} finally {
			await act("savePrinters", settingsFor(office.uri));
		}
	});

	it("offers the printing API to other plugins, with the same checks", async () => {
		await act("savePrinters", withBoardRoom());
		try {
			const api = host.exportsOf(PRINTER) as PrinterExports;
			expect(await host.as(ADA, () => api.canPrint())).toBe(true);
			expect(await host.as({ kind: "anonymous" }, () => api.canPrint())).toBe(
				false,
			);
			expect(await host.as(GRACE, () => api.listPrinters())).toEqual([
				{ id: "office", name: "Office", isDefault: true },
			]);
			await expect(
				host.as(GRACE, () =>
					api.printDocument({
						source: { protocolId: "p-1" },
						printerId: "board",
					}),
				),
			).rejects.toThrow("printer_unknown");
			const jobId = await host.as(ADA, () =>
				api.printDocument({
					source: { protocolId: "p-1" },
					options: { copies: 3 },
				}),
			);
			expect(await rowOf(jobId)).toMatchObject({
				protocolId: "p-1",
				printerId: "office",
				requestedBy: "u-ada",
			});
		} finally {
			await act("savePrinters", settingsFor(office.uri));
		}
	});

	it("prints a block of a chosen version on a chosen printer through the library API", async () => {
		await act("savePrinters", withBoardRoom());
		try {
			const api = host.exportsOf(PRINTER) as PrinterExports;
			const jobId = await host.as(ADA, () =>
				api.printDocument({
					source: { protocolId: "p-1", version: "public", blockRef: "b1" },
					printerId: "board",
				}),
			);
			expect(await rowOf(jobId)).toMatchObject({
				protocolId: "p-1",
				version: "public",
				blockRef: "b1",
				printerId: "board",
			});
		} finally {
			await act("savePrinters", settingsFor(office.uri));
		}
	});

	it("sends the administrator's raw IPP attributes, unless a print option already sets the attribute", async () => {
		await act("savePrinters", {
			printers: [
				{
					id: "office",
					name: "Office",
					uri: office.uri,
					defaults: {
						sides: "two-sided-long-edge",
						rawIppAttributes: [
							{ name: "job-priority", value: "50" },
							{ name: "job-hold-until", value: "no-hold" },
							{ name: "x-test-flag", value: "true" },
							{ name: "copies", value: "9" },
						],
					},
					userOverridable: ["copies"],
				},
			],
			defaultPrinterId: "office",
			maxCopies: 5,
		});
		try {
			const { jobId } = await act<{ jobId: string }>("print", {
				protocolId: "p-1",
				options: { copies: 2 },
			});
			const before = office.jobs().length;
			await submitJob(jobId);
			const sent = office.jobs().slice(before);
			expect(sent[0]!.attributes).toMatchObject({
				"job-priority": 50,
				"job-hold-until": "no-hold",
				"x-test-flag": true,
				copies: 2,
			});
		} finally {
			await act("savePrinters", settingsFor(office.uri));
		}
	});
});

describe("the actions' connections", () => {
	it("lists the jobs of two users at once, each inside its own transaction, without waiting for a second connection", async () => {
		// Each call holds a connection of the plugin's pool (two) in its transaction and runs its queries on it.
		const jobs = host.action(PRINTER, "jobs")!;
		const askInTransaction = () =>
			host
				.db(PRINTER)
				.transaction(
					(tx) =>
						jobs.def.handler(
							{} as never,
							{ db: tx, actor: ADA } as never,
						) as Promise<unknown>,
				);
		await expect(
			Promise.all([askInTransaction(), askInTransaction()]),
		).resolves.toEqual([expect.any(Array), expect.any(Array)]);
	}, 10_000);
});
