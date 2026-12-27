import type { PluginId } from "@tingbok/plugin-sdk";
import {
	createTestHost,
	databaseFromEnv,
	type TestHost,
} from "@tingbok/plugin-sdk/testing";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { eq } from "drizzle-orm";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import { encodeRequest, ipp, JOB_STATE } from "./ipp.ts";
import { ippTransport, progressOf, type SendIpp } from "./ipp-transport.ts";
import en from "./messages/english.ts";
import { BUILT_IN_DEFAULTS } from "./options.ts";
import { printJob } from "./schema.ts";
import {
	type Deps,
	isoOf,
	jobRow,
	jobsOf,
	poll,
	queueJob,
	submit,
	testConnection,
} from "./service.ts";
import { IppSendError } from "./transport.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_printer_", Object.keys(en)),
);

const PRINTER = "builtin:printer" as PluginId;
const PRINTER_URI = "ipp://printer.test/ipp/print";
const PDF = new TextEncoder().encode("%PDF-1.4 test");
const database = await useTestDatabase();

let host: TestHost;

beforeAll(async () => {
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
	});
	return async () => host.close();
});

/** The services with an IPP printer that answers through `send`. */
const printing = <T extends { send: SendIpp }>({ send, ...deps }: T) => ({
	...deps,
	transportOf: () => ippTransport(send),
});

/** The services of a test: an in-memory document store and recorded side effects. */
function harness({
	send = async () => {
		throw new Error("the test sent nothing");
	},
	...overrides
}: Partial<Deps> & { send?: SendIpp } = {}) {
	const files = new Map<string, Uint8Array>();
	const calls = {
		audits: [] as string[],
		finished: [] as string[],
		enqueued: [] as string[],
	};
	const deps: Deps = {
		db: host.db(PRINTER),
		storage: {
			put: async (key, data) => {
				files.set(key, data);
			},
			get: async (key) => files.get(key),
			delete: async (key) => {
				files.delete(key);
			},
		},
		...printing({ send }),
		now: () => Temporal.Now.instant(),
		newId: () => crypto.randomUUID(),
		queued: async () => undefined,
		audit: async (_tx, entry) => {
			calls.audits.push(entry.action);
		},
		finished: async (_tx, payload) => {
			calls.finished.push(payload.state);
		},
		enqueue: async (name, _id, startAfter) => {
			calls.enqueued.push(startAfter === undefined ? name : `${name}@later`);
		},
		...overrides,
	};
	return { deps, files, calls };
}

/** A job queued through the service, with its document stored. */
async function queue(deps: Deps, protocolId: string | undefined = "p-1") {
	return queueJob(deps, {
		...(protocolId !== undefined
			? { protocolId, version: "public" as const }
			: {}),
		printer: { id: "office", name: "Office", uri: PRINTER_URI },
		requestedBy: "u-ada",
		jobName: "Minutes",
		options: BUILT_IN_DEFAULTS,
		document: PDF,
	});
}

/** A printer's response with a status and groups. */
const response = (
	status: number,
	groups: Parameters<typeof encodeRequest>[2] = [],
) => encodeRequest(status, 1, groups);

/** A response that names a job and its state. */
const jobReply = (state: number | undefined, id = 7) =>
	response(0, [
		{
			group: "job",
			attributes: {
				"job-id": ipp.integer(id),
				...(state !== undefined ? { "job-state": ipp.enumeration(state) } : {}),
			},
		},
	]);

describe("queueing", () => {
	it("removes the stored document when the transaction does not commit", async () => {
		const { deps, files } = harness({
			queued: async () => {
				throw new Error("the transaction failed");
			},
		});
		await expect(queue(deps)).rejects.toThrow("the transaction failed");
		expect(files.size).toBe(0);
	});

	it("queues a job for the user and writes the audit entry", async () => {
		const { deps, files, calls } = harness();
		const jobId = await queue(deps);
		expect(files.has(`print/${jobId}.pdf`)).toBe(true);
		expect(calls.audits).toEqual(["job.queued"]);
		expect((await jobRow(deps, jobId))?.state).toBe("queued");
	});

	it("lists a user's jobs, newest first", async () => {
		const { deps } = harness();
		await queue(deps, undefined);
		const jobs = await jobsOf(deps, "u-ada");
		expect(jobs.length).toBeGreaterThan(0);
		expect(jobs.every((job) => job.requestedBy === "u-ada")).toBe(true);
		const times = jobs.map((job) => job.createdAt);
		expect([...times].sort().reverse()).toEqual(times);
	});
});

describe("sending", () => {
	it("does nothing for a job that is unknown or no longer queued", async () => {
		const { deps, calls } = harness();
		await submit(deps, crypto.randomUUID());
		const jobId = await queue(deps);
		await submit(
			printing({ ...deps, send: async () => jobReply(JOB_STATE.processing) }),
			jobId,
		);
		await submit(deps, jobId);
		expect(calls.finished).toEqual([]);
	});

	it("fails a job whose document is gone, without sending it", async () => {
		const sent: Uint8Array[] = [];
		const h = harness({
			send: async (uri, body) => {
				sent.push(body);
				return jobReply(JOB_STATE.processing);
			},
		});
		const jobId = await queue(h.deps);
		h.files.clear();
		await submit(h.deps, jobId);
		expect(sent).toEqual([]);
		expect((await jobRow(h.deps, jobId))?.state).toBe("failed");
		expect(h.calls.finished).toEqual(["failed"]);
	});

	it("marks a job that the printer answered in no IPP as unknown", async () => {
		const h = harness({
			send: async () => new Uint8Array([1, 2, 3]),
		});
		const jobId = await queue(h.deps);
		await submit(h.deps, jobId);
		expect(await jobRow(h.deps, jobId)).toMatchObject({
			state: "unknown",
			lastError: "The printer's reply is not IPP",
		});
	});

	it("fails a job the printer refused", async () => {
		const h = harness({ send: async () => response(0x0400) });
		const jobId = await queue(h.deps);
		await submit(h.deps, jobId);
		expect(await jobRow(h.deps, jobId)).toMatchObject({ state: "failed" });
		expect((await jobRow(h.deps, jobId))?.lastError).toContain("status 400");
	});

	it("marks a job unknown when the printer names no job", async () => {
		const h = harness({ send: async () => response(0) });
		const jobId = await queue(h.deps);
		await submit(h.deps, jobId);
		expect((await jobRow(h.deps, jobId))?.state).toBe("unknown");
	});

	it("ends a job the printer already finished, and removes its document", async () => {
		const h = harness({ send: async () => jobReply(JOB_STATE.completed, 9) });
		const jobId = await queue(h.deps);
		await submit(h.deps, jobId);
		expect(await jobRow(h.deps, jobId)).toMatchObject({
			state: "completed",
			printerJobId: 9,
		});
		expect(h.files.size).toBe(0);
		expect(h.calls.finished).toEqual(["completed"]);
		expect(h.calls.enqueued).toEqual([]);
	});

	it("records a job still running as submitted, and polls it later", async () => {
		const h = harness({ send: async () => jobReply(JOB_STATE.processing, 4) });
		const jobId = await queue(h.deps);
		await submit(h.deps, jobId);
		expect(await jobRow(h.deps, jobId)).toMatchObject({
			state: "submitted",
			printerJobId: 4,
		});
		expect(h.calls.enqueued).toEqual(["poll@later"]);
	});

	it("records a job whose reply names no state as submitted, and polls it", async () => {
		const h = harness({ send: async () => jobReply(undefined, 21) });
		const jobId = await queue(h.deps);
		await submit(h.deps, jobId);
		expect(await jobRow(h.deps, jobId)).toMatchObject({
			state: "submitted",
			printerJobId: 21,
		});
		expect(h.calls.enqueued).toEqual(["poll@later"]);
	});

	it("keeps a job queued after a refusal before sending, then fails it at the last attempt", async () => {
		const refused = () =>
			Promise.reject(
				new IppSendError("The printer cannot be reached", true, {
					cause: new Error("refused"),
				}),
			);
		const h = harness({ send: refused });
		const jobId = await queue(h.deps);
		await expect(submit(h.deps, jobId)).rejects.toThrow(
			"The printer cannot be reached",
		);
		expect(await jobRow(h.deps, jobId)).toMatchObject({
			state: "queued",
			attempts: 1,
		});
		for (let attempt = 2; attempt < 6; attempt += 1) {
			await expect(submit(h.deps, jobId)).rejects.toThrow();
		}
		await submit(h.deps, jobId);
		expect(await jobRow(h.deps, jobId)).toMatchObject({
			state: "failed",
			attempts: 6,
		});
	});

	it("marks a job unknown when the connection is lost after sending, and never sends it again", async () => {
		let sends = 0;
		const h = harness({
			send: async () => {
				sends += 1;
				throw new IppSendError("The connection to the printer was lost", false);
			},
		});
		const jobId = await queue(h.deps);
		await submit(h.deps, jobId);
		await submit(h.deps, jobId);
		expect(sends).toBe(1);
		expect(await jobRow(h.deps, jobId)).toMatchObject({
			state: "unknown",
			lastError: "The connection to the printer was lost",
		});
	});

	it("marks a job unknown for an error that is not a send error", async () => {
		const h = harness({
			send: async () => {
				throw "not an error";
			},
		});
		const jobId = await queue(h.deps);
		await submit(h.deps, jobId);
		expect(await jobRow(h.deps, jobId)).toMatchObject({
			state: "unknown",
			lastError: "The connection was lost",
		});
	});
});

describe("polling", () => {
	it("ignores a job that is not submitted, or that names no printer job", async () => {
		const { deps } = harness();
		await poll(deps, crypto.randomUUID());
		const jobId = await queue(deps);
		await poll(deps, jobId);
		expect((await jobRow(deps, jobId))?.state).toBe("queued");
	});

	it("records a final state the printer reports, and removes the document", async () => {
		const h = harness({ send: async () => jobReply(JOB_STATE.processing, 11) });
		const jobId = await queue(h.deps);
		await submit(h.deps, jobId);
		await poll(
			printing({
				...h.deps,
				send: async () => jobReply(JOB_STATE.completed, 11),
			}),
			jobId,
		);
		expect(await jobRow(h.deps, jobId)).toMatchObject({ state: "completed" });
		expect(h.files.size).toBe(0);
		expect(h.calls.finished).toEqual(["completed"]);
	});

	it("polls again while the printer reports the job as running", async () => {
		const h = harness({ send: async () => jobReply(JOB_STATE.processing, 12) });
		const jobId = await queue(h.deps);
		await submit(h.deps, jobId);
		h.calls.enqueued.length = 0;
		await poll(h.deps, jobId);
		expect(h.calls.enqueued).toEqual(["poll@later"]);
		expect((await jobRow(h.deps, jobId))?.state).toBe("submitted");
	});

	it("keeps polling when the printer cannot be asked, until the timeout", async () => {
		const h = harness({ send: async () => jobReply(JOB_STATE.processing, 13) });
		const jobId = await queue(h.deps);
		await submit(h.deps, jobId);
		const failing = printing({
			...h.deps,
			send: async () => {
				throw new Error("offline");
			},
		});
		h.calls.enqueued.length = 0;
		await poll(failing, jobId);
		expect(h.calls.enqueued).toEqual(["poll@later"]);
		expect((await jobRow(h.deps, jobId))?.state).toBe("submitted");
	});

	it("leaves a job that another worker finished first as it is", async () => {
		const h = harness({ send: async () => jobReply(JOB_STATE.processing, 17) });
		const jobId = await queue(h.deps);
		await submit(h.deps, jobId);
		await poll(
			printing({
				...h.deps,
				send: async () => {
					await host
						.db(PRINTER)
						.update(printJob)
						.set({ state: "aborted" })
						.where(eq(printJob.id, jobId));
					return jobReply(JOB_STATE.completed, 17);
				},
			}),
			jobId,
		);
		expect(await jobRow(h.deps, jobId)).toMatchObject({ state: "aborted" });
		expect(h.calls.finished).toEqual([]);
	});

	it("reports a reply that is not IPP as no state, and gives up after the timeout", async () => {
		const h = harness({ send: async () => jobReply(JOB_STATE.processing, 14) });
		const jobId = await queue(h.deps);
		await submit(h.deps, jobId);
		const row = await jobRow(h.deps, jobId);
		const later = Temporal.Instant.from(row!.createdAt).add({ hours: 25 });
		await poll(
			printing({
				...h.deps,
				now: () => later,
				send: async () => new Uint8Array([9, 9]),
			}),
			jobId,
		);
		expect(await jobRow(h.deps, jobId)).toMatchObject({
			state: "unknown",
			lastError: "The printer named no final state in time",
		});
	});

	it("gives up on a job the printer still reports as running after the timeout", async () => {
		const h = harness({ send: async () => jobReply(JOB_STATE.processing, 15) });
		const jobId = await queue(h.deps);
		await submit(h.deps, jobId);
		const row = await jobRow(h.deps, jobId);
		const later = Temporal.Instant.from(row!.createdAt).add({ hours: 25 });
		await poll({ ...h.deps, now: () => later }, jobId);
		expect((await jobRow(h.deps, jobId))?.state).toBe("unknown");
	});

	it("records an aborted job as failed, with its final state", async () => {
		const h = harness({ send: async () => jobReply(JOB_STATE.processing, 16) });
		const jobId = await queue(h.deps);
		await submit(h.deps, jobId);
		await poll(
			printing({
				...h.deps,
				send: async () => jobReply(JOB_STATE.aborted, 16),
			}),
			jobId,
		);
		expect((await jobRow(h.deps, jobId))?.state).toBe("aborted");
		expect(h.calls.finished).toEqual(["aborted"]);
	});
});

describe("removing documents", () => {
	/** A store whose removals fail: a job's state must not depend on them. */
	const failingDelete = (files: Map<string, Uint8Array>) => ({
		put: async (key: string, data: Uint8Array) => {
			files.set(key, data);
		},
		get: async (key: string) => files.get(key),
		delete: async () => {
			throw new Error("storage is down");
		},
	});

	it("keeps the transaction's error when the document cannot be removed either", async () => {
		const base = harness();
		const h = harness({
			storage: failingDelete(base.files),
			queued: async () => {
				throw new Error("the transaction failed");
			},
		});
		await expect(queue(h.deps)).rejects.toThrow("the transaction failed");
	});

	it("ends a refused job even when its document cannot be removed", async () => {
		const base = harness({ send: async () => response(0x0400) });
		const h = harness({
			storage: failingDelete(base.files),
			send: async () => response(0x0400),
		});
		const jobId = await queue(h.deps);
		await submit(h.deps, jobId);
		expect(await jobRow(h.deps, jobId)).toMatchObject({ state: "failed" });
	});

	it("fails a job whose document reference is gone, without sending it", async () => {
		let sent = false;
		const h = harness({
			send: async () => {
				sent = true;
				return jobReply(JOB_STATE.processing);
			},
		});
		const jobId = await queue(h.deps);
		await host
			.db(PRINTER)
			.update(printJob)
			.set({ fileKey: null })
			.where(eq(printJob.id, jobId));
		await submit(h.deps, jobId);
		expect(sent).toBe(false);
		expect(await jobRow(h.deps, jobId)).toMatchObject({
			state: "failed",
			lastError: "The document is no longer stored",
		});
		expect(h.calls.finished).toEqual(["failed"]);
	});
});

describe("helpers", () => {
	it("maps the printer's job states to the progress of a job", () => {
		expect(progressOf(JOB_STATE.completed)).toBe("completed");
		expect(progressOf(JOB_STATE.aborted)).toBe("aborted");
		expect(progressOf(JOB_STATE.canceled)).toBe("canceled");
		expect(progressOf(JOB_STATE.processing)).toBe("printing");
		expect(progressOf(undefined)).toBe("printing");
	});

	it("stores instants as UTC text with milliseconds", () => {
		expect(isoOf(Temporal.Instant.from("2026-12-14T07:05:09.123456Z"))).toBe(
			"2026-12-14T07:05:09.123Z",
		);
	});

	it("reports a printer's attributes, and nothing for a printer that cannot be reached", async () => {
		const reachable = await testConnection(
			async () =>
				response(0, [
					{
						group: "printer",
						attributes: {
							"printer-state": ipp.enumeration(3),
							"document-format-supported": [ipp.mime("application/pdf")],
						},
					},
				]),
			{ id: "office", name: "Office", uri: PRINTER_URI },
		);
		expect(reachable?.state).toBe("idle");
		expect(reachable?.formats).toContain("application/pdf");

		const unreachable = await testConnection(
			async () => {
				throw new Error("offline");
			},
			{ id: "office", name: "Office", uri: PRINTER_URI },
		);
		expect(unreachable).toBeUndefined();
	});

	it("reports a reply that is not IPP as no attributes", async () => {
		const unreadable = await testConnection(
			async () => new Uint8Array([1, 2, 3]),
			{
				id: "office",
				name: "Office",
				uri: PRINTER_URI,
			},
		);
		expect(unreadable).toBeUndefined();
	});

	it("reads a job row by id, and has none for an unknown id", async () => {
		const { deps } = harness();
		const jobId = await queue(deps);
		expect((await jobRow(deps, jobId))?.id).toBe(jobId);
		expect(await jobRow(deps, crypto.randomUUID())).toBeUndefined();
		const [row] = await host
			.db(PRINTER)
			.select()
			.from(printJob)
			.where(eq(printJob.id, jobId));
		expect(row?.printerName).toBe("Office");
	});
});
