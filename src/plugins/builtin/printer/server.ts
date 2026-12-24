import { defineServer } from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import * as v from "valibot";
import { registerDatasets } from "./datasets.ts";
import { m } from "./i18n.gen.js";
import manifest, {
	globalSettings,
	type PrinterSetting,
	printerSetting,
	type StoredPrinter,
	userSettings,
} from "./manifest.ts";
import {
	type OptionChoice,
	type OptionKey,
	type PrintOptions,
	printOptionsSchema,
	resolvePrintOptions,
} from "./options.ts";
import { PRINT_JOB_STATES, type PrintJobState } from "./schema.ts";
import {
	type Deps,
	isoOf,
	type JobRow,
	jobRow,
	jobsOf,
	poll,
	type PrinterRef,
	queueJob,
	submit,
	testConnection,
} from "./service.ts";
import { testPagePdf } from "./test-page.ts";
import type { PrinterChoice, PrinterExports } from "./types.ts";
import { sendIpp } from "./transport.ts";

/** The actor the host passes to an action (a user, a token, the system or nobody). */
type Actor = { kind: "user" | "token" | "system" | "anonymous"; id?: string };

const PRINT_VERSION = v.picklist(["public", "internal"]);
const jobId = v.pipe(v.string(), v.minLength(1), v.maxLength(64));
const printerId = v.pipe(v.string(), v.regex(/^[a-z0-9][a-z0-9-]{0,39}$/));

/** The permission to print; a printer's allowed groups restrict it further. */
const PRINT_PERMISSION = "builtin:printer.print";

const jobView = v.object({
	id: v.string(),
	jobName: v.string(),
	printerName: v.string(),
	state: v.picklist(PRINT_JOB_STATES),
	protocolId: v.optional(v.string()),
	version: v.optional(PRINT_VERSION),
	lastError: v.optional(v.string()),
	createdAt: v.string(),
	updatedAt: v.string(),
	reprintable: v.boolean(),
});

const queued = v.object({ jobId: v.string() });
const jobEvent = v.object({
	jobId: v.string(),
	state: v.picklist(PRINT_JOB_STATES),
	protocolId: v.optional(v.string()),
});

const declared = {
	// The printers the caller may choose from: names and ids only, never the URIs.
	printers: {
		input: v.object({}),
		output: v.array(
			v.object({ id: v.string(), name: v.string(), isDefault: v.boolean() }),
		),
	},
	// A print of a protocol: the PDF of the chosen version (public by default), queued for the printer.
	print: {
		input: v.object({
			protocolId: v.string(),
			version: v.optional(PRINT_VERSION),
			blockRef: v.optional(v.string()),
			printerId: v.optional(printerId),
			options: v.optional(printOptionsSchema),
		}),
		output: v.object({ jobId: v.string() }),
	},
	jobs: {
		input: v.object({}),
		output: v.array(jobView),
	},
	printAgain: {
		input: v.object({ jobId }),
		output: v.object({ jobId: v.string() }),
	},
	// Administration: the complete configuration, addresses included, for the administrator only.
	printerSettings: {
		input: v.object({}),
		output: v.object({
			printers: v.array(printerSetting),
			defaultPrinterId: v.optional(v.string()),
			maxCopies: v.number(),
		}),
	},
	savePrinters: {
		input: v.object({
			printers: v.array(printerSetting),
			defaultPrinterId: v.optional(printerId),
			maxCopies: v.optional(
				v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(100)),
			),
		}),
		output: v.object({}),
	},
	testConnection: {
		input: v.object({ printerId }),
		output: v.optional(
			v.object({
				state: v.string(),
				reasons: v.array(v.string()),
				formats: v.array(v.string()),
				sides: v.array(v.string()),
				colorModes: v.array(v.string()),
				media: v.array(v.string()),
			}),
		),
	},
	testPage: {
		input: v.object({ printerId }),
		output: v.object({ jobId: v.string() }),
	},
};

/** The row as the job list shows it. Only a protocol's job can be printed again. */
function viewOf(row: JobRow) {
	return {
		id: row.id,
		jobName: row.jobName,
		printerName: row.printerName,
		state: row.state as PrintJobState,
		...(row.protocolId !== null ? { protocolId: row.protocolId } : {}),
		...(row.version !== null
			? { version: row.version as "public" | "internal" }
			: {}),
		...(row.lastError !== null ? { lastError: row.lastError } : {}),
		createdAt: row.createdAt,
		updatedAt: row.updatedAt,
		reprintable: row.protocolId !== null,
	};
}

/** The printer an action names, or the one the user prefers, or the instance default. */
function chooseRef(
	printers: readonly StoredPrinter[],
	defaultPrinterId: string | undefined,
	requested: string | undefined,
): StoredPrinter {
	const id = requested ?? defaultPrinterId;
	const printer = printers.find((candidate) => candidate.id === id);
	if (printer === undefined) throw new Error("printer-unknown");
	return printer;
}

function refOf(printer: StoredPrinter): PrinterRef {
	return { id: printer.id, name: printer.name, uri: printer.uri };
}

export default defineServer({
	manifest,
	actions: declared,
	setup: (ctx) => {
		registerDatasets(ctx.datasets);
		// An action passes its transaction's `db`: its connection is held by the transaction, so a query on the
		// plugin's pool would wait for a second connection (the pool has two) and could wait forever.
		const send: Deps["send"] = (uri, body) =>
			sendIpp(uri, body, { http: ctx.http });
		const deps = (db: Deps["db"] = ctx.db): Deps => ({
			db,
			storage: ctx.storage,
			send,
			now: () => Temporal.Now.instant(),
			newId: () => crypto.randomUUID(),
			queued: async (tx, id) => {
				await ctx.hooks.run(queuedPoint, { jobId: id }, { tx });
			},
			audit: (tx, entry) => ctx.audit.write(tx, entry),
			finished: (tx, payload) =>
				(payload.state === "completed" ? completedEvent : failedEvent).emit(
					tx,
					{
						jobId: payload.jobId,
						state: payload.state,
						...(payload.protocolId !== undefined
							? { protocolId: payload.protocolId }
							: {}),
					},
				),
			enqueue: (name, id, startAfter) =>
				ctx.jobs.enqueue(
					name,
					{ jobId: id },
					{ key: `${name}:${id}:${isoOf(startAfter)}`, startAfter },
				),
		});

		// The point a queued job records in its transaction; its after handler sends the job once the
		// transaction has committed (the outbox delivers at least once; the key makes the send single).
		const queuedPoint = ctx.hooks.defineHook("job.queued", queued);
		ctx.hooks.after(queuedPoint, async ({ jobId: id }) => {
			await ctx.jobs.enqueue("submit", { jobId: id }, { key: `submit:${id}` });
		});
		const completedEvent = ctx.events.define("job.completed", jobEvent);
		const failedEvent = ctx.events.define("job.failed", jobEvent);

		ctx.jobs.define<{ jobId: string }>("submit", ({ jobId: id }) =>
			submit(deps(), id),
		);
		ctx.jobs.define<{ jobId: string }>("poll", ({ jobId: id }) =>
			poll(deps(), id),
		);

		/** The printer and the options of a print, with the caller's saved preferences applied. */
		const printerFor = async (actor: Actor, requested?: string) => {
			const settings = v.parse(globalSettings, await ctx.settings.global.get());
			const user =
				actor.id === undefined
					? {}
					: v.parse(userSettings, await ctx.settings.user(actor.id).get());
			const printer = chooseRef(
				settings.printers,
				settings.defaultPrinterId,
				requested ?? user.preferredPrinterId,
			);
			// A printer the actor's groups exclude is unknown to them, so the refusal does not name it.
			if (!(await mayPrint(actor, printer))) throw new Error("printer-unknown");
			return { settings, user, printer };
		};

		const optionsFor = (
			printer: StoredPrinter,
			maxCopies: number,
			user: OptionChoice,
			job: OptionChoice | undefined,
		): PrintOptions =>
			resolvePrintOptions(
				{
					defaults: printer.defaults,
					userOverridable: printer.userOverridable as OptionKey[],
					maxCopies,
				},
				user,
				job,
			);

		/** Exports the PDF for the actor (the export checks the version and the actor), then queues it. */
		const queueProtocol = async (
			actor: Actor,
			input: {
				protocolId: string;
				version?: "public" | "internal";
				blockRef?: string;
				printerId?: string;
				options?: OptionChoice;
			},
			db: Deps["db"] = ctx.db,
		): Promise<string> => {
			if (actor.kind !== "user" || actor.id === undefined) {
				throw new Error("printing needs a signed-in user");
			}
			const { settings, user, printer } = await printerFor(
				actor,
				input.printerId,
			);
			const version = input.version ?? "public";
			const pdf = await ctx.protocols.exportPdf({
				protocolId: input.protocolId,
				version,
				...(input.blockRef !== undefined ? { blockRef: input.blockRef } : {}),
				actor: { kind: "user", id: actor.id },
			});
			if (pdf === undefined) throw new Error("protocol-not-found");
			return queueJob(deps(db), {
				protocolId: input.protocolId,
				...(input.blockRef !== undefined ? { blockRef: input.blockRef } : {}),
				version,
				printer: refOf(printer),
				requestedBy: actor.id,
				jobName: pdf.filename,
				options: optionsFor(
					printer,
					settings.maxCopies,
					{ copies: user.copies },
					input.options,
				),
				document: pdf.bytes,
			});
		};

		/** Whether the actor may print on the printer: the print permission, and one of its allowed groups. */
		const mayPrint = (actor: Actor, printer: StoredPrinter) =>
			ctx.permissions.allows({
				actor,
				permission: PRINT_PERMISSION,
				groups: printer.allowedGroups ?? [],
			});

		/** The printers the actor may print on, as the caller chooses them. */
		const printersFor = async (actor: Actor): Promise<PrinterChoice[]> => {
			const settings = v.parse(globalSettings, await ctx.settings.global.get());
			const allowed = await Promise.all(
				settings.printers.map((printer) => mayPrint(actor, printer)),
			);
			return settings.printers
				.filter((_printer, index) => allowed[index])
				.map((printer) => ({
					id: printer.id,
					name: printer.name,
					isDefault: printer.id === settings.defaultPrinterId,
				}));
		};

		// The jobs navigation link shows to a user who may print on at least one printer.
		ctx.availability.define(
			"jobs",
			async (actor) => (await printersFor(actor)).length > 0,
		);

		ctx.actions.define("printers", {
			...declared.printers,
			permission: "builtin:printer.print",
			handler: async (_input, { actor }) => printersFor(actor),
		});

		ctx.actions.define("print", {
			...declared.print,
			permission: "builtin:printer.print",
			handler: async (input, { actor, db }) => ({
				jobId: await queueProtocol(actor, input, db),
			}),
		});

		ctx.actions.define("jobs", {
			...declared.jobs,
			permission: "builtin:printer.print",
			handler: async (_input, { actor, db }) =>
				actor.id === undefined
					? []
					: (await jobsOf(deps(db), actor.id)).map(viewOf),
		});

		// A reprint prints the same protocol version again, from the current export; the job's own
		// options apply again. Only the user who queued the job may reprint it.
		ctx.actions.define("printAgain", {
			...declared.printAgain,
			permission: "builtin:printer.print",
			handler: async (input, { actor, db }) => {
				const row = await jobRow(deps(db), input.jobId);
				if (
					row === undefined ||
					row.protocolId === null ||
					row.version === null ||
					row.requestedBy === null ||
					row.requestedBy !== actor.id
				) {
					throw new Error("job-not-found");
				}
				return {
					jobId: await queueProtocol(
						actor,
						{
							protocolId: row.protocolId,
							version: row.version as "public" | "internal",
							...(row.blockRef !== null ? { blockRef: row.blockRef } : {}),
							printerId: row.printerId,
							options: row.options as OptionChoice,
						},
						db,
					),
				};
			},
		});

		ctx.actions.define("printerSettings", {
			...declared.printerSettings,
			permission: "builtin:printer.manage",
			handler: async () => {
				const settings = v.parse(
					globalSettings,
					await ctx.settings.global.get(),
				);
				// The stored printers passed the checks of `savePrinters` when they were saved.
				return {
					printers: settings.printers as PrinterSetting[],
					defaultPrinterId: settings.defaultPrinterId,
					maxCopies: settings.maxCopies,
				};
			},
		});

		ctx.actions.define("savePrinters", {
			...declared.savePrinters,
			permission: "builtin:printer.manage",
			handler: async (input) => {
				const ids = input.printers.map((printer) => printer.id);
				if (new Set(ids).size !== ids.length)
					throw new Error("printer-duplicate");
				if (
					input.defaultPrinterId !== undefined &&
					!ids.includes(input.defaultPrinterId)
				) {
					throw new Error("printer-unknown");
				}
				await ctx.settings.global.set({
					printers: input.printers,
					...(input.defaultPrinterId !== undefined
						? { defaultPrinterId: input.defaultPrinterId }
						: {}),
					...(input.maxCopies !== undefined
						? { maxCopies: input.maxCopies }
						: {}),
				});
				return {};
			},
		});

		ctx.actions.define("testConnection", {
			...declared.testConnection,
			permission: "builtin:printer.manage",
			handler: async (input) => {
				const { printer } = await printerFor(
					{ kind: "system" },
					input.printerId,
				);
				return testConnection(send, refOf(printer));
			},
		});

		ctx.actions.define("testPage", {
			...declared.testPage,
			permission: "builtin:printer.manage",
			handler: async (input, { actor, db }) => {
				const { settings, printer } = await printerFor(
					{ kind: "system" },
					input.printerId,
				);
				const now = Temporal.Now.instant();
				const jobIdOf = await queueJob(deps(db), {
					printer: refOf(printer),
					...(actor.id !== undefined ? { requestedBy: actor.id } : {}),
					jobName: m.test_page_title(),
					options: optionsFor(printer, settings.maxCopies, {}, undefined),
					document: testPagePdf([
						m.test_page_title(),
						m.test_page_printer({ name: printer.name }),
						m.test_page_time({ time: isoOf(now) }),
					]),
				});
				return { jobId: jobIdOf };
			},
		});

		// The library API: other plugins print through these, for the user they act for.
		const api: PrinterExports = {
			printDocument: (input, actor) =>
				queueProtocol(actor, {
					protocolId: input.source.protocolId,
					...(input.source.version !== undefined
						? { version: input.source.version }
						: {}),
					...(input.source.blockRef !== undefined
						? { blockRef: input.source.blockRef }
						: {}),
					...(input.printerId !== undefined
						? { printerId: input.printerId }
						: {}),
					...(input.options !== undefined ? { options: input.options } : {}),
				}),
			listPrinters: (actor) => printersFor(actor),
			canPrint: (actor) =>
				ctx.permissions.allows({ actor, permission: PRINT_PERMISSION }),
		};
		return api;
	},
});
