import {
	ActionAbort,
	createProviders,
	defineServer,
	exportsFor,
	HookAbort,
	type I18nKey,
	type PluginId,
} from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import * as v from "valibot";
import { registerDatasets } from "./datasets.ts";
import { m } from "./i18n.gen.js";
import { ippTransport, type SendIpp } from "./ipp-transport.ts";
import manifest, {
	globalSettings,
	type PrinterSetting,
	printerSetting,
	type StoredPrinter,
	userSettings,
} from "./manifest.ts";
import {
	COLOR_MODES,
	type OptionChoice,
	type OptionKey,
	ORIENTATIONS,
	printerDefaultsSchema,
	type PrintOptions,
	printOptionsSchema,
	resolvePrintOptions,
	SIDES,
} from "./options.ts";
import { PRINT_JOB_STATES, type PrintJobState } from "./states.ts";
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
import type {
	PrintBeforeQueue,
	PrinterChoice,
	PrinterExports,
	PrintTransport,
} from "./types.ts";
import { sendIpp } from "./transport.ts";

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

/** Whether this is the content of a PDF. */
const isPdf = (document: unknown) =>
	document instanceof Uint8Array &&
	new TextDecoder("latin1").decode(document.subarray(0, 5)) === "%PDF-";

const queued = v.object({ jobId: v.string() });
const beforeQueue = v.object({
	sender: v.string(),
	printerId: v.string(),
	protocolId: v.optional(v.string()),
	version: v.optional(PRINT_VERSION),
	blockRef: v.optional(v.string()),
	requestedBy: v.optional(v.string()),
	jobName: v.string(),
	options: v.object({
		...printerDefaultsSchema.entries,
		copies: v.pipe(v.number(), v.integer(), v.minValue(1)),
		sides: v.picklist(SIDES),
		colorMode: v.picklist(COLOR_MODES),
		media: v.string(),
		orientation: v.picklist(ORIENTATIONS),
	}),
	document: v.custom<Uint8Array>(isPdf, "The document is not a PDF"),
});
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
			/** What other plugins offer to connect a printer, besides IPP. */
			transports: v.array(
				v.object({
					key: v.string(),
					label: v.string(),
					/** The label of the address it asks for; absent when it asks for none. */
					address: v.optional(v.string()),
					testable: v.boolean(),
				}),
			),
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
	if (printer === undefined) throw new ActionAbort(m.error_printer_unknown);
	return printer;
}

const refOf = ({ id, name, uri, transport }: StoredPrinter): PrinterRef => ({
	id,
	name,
	uri,
	...(transport === undefined ? {} : { transport }),
});

/** The text of a message another plugin gave as a label. */
const textOf = (label: I18nKey) => (label as unknown as () => string)();

export default defineServer({
	manifest,
	actions: declared,
	setup: (ctx) => {
		registerDatasets(ctx.datasets);
		// An action passes its transaction's `db`: its connection is held by the transaction, so a query on the
		// plugin's pool would wait for a second connection (the pool has two) and could wait forever.
		const send: SendIpp = (uri, body) => sendIpp(uri, body, { http: ctx.http });
		const ipp = ippTransport(send);
		const transports = createProviders<PrintTransport>(ctx.plugins);
		const deps = (db: Deps["db"] = ctx.db): Deps => ({
			db,
			storage: ctx.storage,
			transportOf: (key) =>
				key === null ? ipp : transports.get(key)?.provider,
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
		const beforePoint = ctx.hooks.defineHook("job.before-queue", beforeQueue);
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
		const printerFor = async (requested?: string) => {
			const settings = v.parse(globalSettings, await ctx.settings.global.get());
			const { id } = ctx.actor();
			const user =
				id === undefined
					? {}
					: v.parse(userSettings, await ctx.settings.user(id).get());
			const printer = chooseRef(
				settings.printers,
				settings.defaultPrinterId,
				requested ?? user.preferredPrinterId,
			);
			// A printer the caller's groups exclude is unknown to them, so the refusal does not name it.
			if (!(await mayPrint(printer))) {
				throw new ActionAbort(m.error_printer_unknown);
			}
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

		/**
		 * Shows a new job to the other plugins, which may change its name, options and document or refuse it, and
		 * queues it. A refusal answers the caller with the plugin's reason.
		 */
		const queueNew = async (
			{
				printer,
				...job
			}: Omit<PrintBeforeQueue, "printerId"> & { printer: StoredPrinter },
			db: Deps["db"] = ctx.db,
		): Promise<string> => {
			let shown: PrintBeforeQueue;
			try {
				shown = (await ctx.hooks.run(beforePoint, {
					...job,
					printerId: printer.id,
				})) as unknown as PrintBeforeQueue;
			} catch (error) {
				if (!(error instanceof HookAbort)) throw error;
				throw new ActionAbort(error.reason, { cause: error });
			}
			// The other plugins' changes are checked here: the point itself takes any patch.
			const { jobName, options, document } = v.parse(beforeQueue, shown);
			return queueJob(deps(db), {
				...job,
				jobName,
				options,
				document,
				printer: refOf(printer),
			});
		};

		/** Who a job is for: the signed-in user, or nobody at system level. Nobody else may print. */
		const requester = (): { requestedBy?: string } => {
			const { kind, id } = ctx.actor();
			if (kind === "system") return {};
			if (kind !== "user" || id === undefined) {
				throw new Error("printing needs a signed-in user");
			}
			return { requestedBy: id };
		};

		/** Exports the PDF for the caller (the export checks what they may read), then queues it. */
		const queueProtocol = async (
			sender: PluginId,
			input: {
				protocolId: string;
				version?: "public" | "internal";
				blockRef?: string;
				printerId?: string;
				options?: OptionChoice;
			},
			db?: Deps["db"],
		): Promise<string> => {
			const asked = requester();
			const { settings, user, printer } = await printerFor(input.printerId);
			const version = input.version ?? "public";
			const pdf = await ctx.protocols.exportPdf({
				protocolId: input.protocolId,
				version,
				...(input.blockRef !== undefined ? { blockRef: input.blockRef } : {}),
			});
			if (pdf === undefined) throw new ActionAbort(m.error_protocol_missing);
			return queueNew(
				{
					sender,
					protocolId: input.protocolId,
					...(input.blockRef !== undefined ? { blockRef: input.blockRef } : {}),
					version,
					...asked,
					printer,
					jobName: pdf.filename,
					options: optionsFor(
						printer,
						settings.maxCopies,
						{ copies: user.copies },
						input.options,
					),
					document: pdf.bytes,
				},
				db,
			);
		};

		/**
		 * Whether the caller may print on the printer: the print permission, and one of its allowed groups. Nobody can
		 * while the plugin that connects it does not run.
		 */
		const mayPrint = async (printer: StoredPrinter) =>
			(printer.transport === undefined ||
				transports.get(printer.transport) !== undefined) &&
			ctx.permissions.allows({
				permission: PRINT_PERMISSION,
				groups: printer.allowedGroups ?? [],
			});

		/** The printers the caller may print on. */
		const printersFor = async (): Promise<PrinterChoice[]> => {
			const settings = v.parse(globalSettings, await ctx.settings.global.get());
			const allowed = await Promise.all(
				settings.printers.map((printer) => mayPrint(printer)),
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
			async () => (await printersFor()).length > 0,
		);

		ctx.actions.define("printers", {
			...declared.printers,
			permission: "builtin:printer.print",
			handler: () => printersFor(),
		});

		ctx.actions.define("print", {
			...declared.print,
			permission: "builtin:printer.print",
			handler: async (input, { db }) => ({
				jobId: await queueProtocol(manifest.id, input, db),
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
						manifest.id,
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
					transports: transports.list().map(({ key, provider }) => ({
						key,
						label: textOf(provider.label),
						...(provider.address === undefined
							? {}
							: { address: textOf(provider.address) }),
						testable: provider.test !== undefined,
					})),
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
					throw new ActionAbort(m.error_printer_unknown);
				}
				const { printers: before } = v.parse(
					globalSettings,
					await ctx.settings.global.get(),
				);
				for (const { id, transport, uri } of input.printers) {
					if (transport === undefined) continue;
					const found = transports.get(transport)?.provider;
					// A printer whose plugin is off stays as it is, so the others can still be saved.
					const kept = before.some(
						(printer) => printer.id === id && printer.transport === transport,
					);
					if (found === undefined && !kept) {
						throw new ActionAbort(m.error_transport_unknown);
					}
					if (found?.address !== undefined && uri === "") {
						throw new ActionAbort(m.error_address_missing);
					}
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
				// Whoever manages the printers tests each of them, whichever groups may print there.
				const { printer } = await ctx.asSystem(() =>
					printerFor(input.printerId),
				);
				if (printer.transport === undefined) {
					return testConnection(send, refOf(printer));
				}
				// `printerFor` refuses a printer whose transport is not there.
				const state = await transports
					.get(printer.transport)!
					.provider.test?.(printer.uri)
					.catch(() => undefined);
				return state === undefined
					? undefined
					: {
							state,
							reasons: [],
							formats: [],
							sides: [],
							colorModes: [],
							media: [],
						};
			},
		});

		ctx.actions.define("testPage", {
			...declared.testPage,
			permission: "builtin:printer.manage",
			handler: async (input, { actor, db }) => {
				const { settings, printer } = await ctx.asSystem(() =>
					printerFor(input.printerId),
				);
				const now = Temporal.Now.instant();
				const jobIdOf = await queueNew(
					{
						sender: manifest.id,
						printer,
						...(actor.id !== undefined ? { requestedBy: actor.id } : {}),
						jobName: m.test_page_title(),
						options: optionsFor(printer, settings.maxCopies, {}, undefined),
						document: testPagePdf([
							m.test_page_title(),
							m.test_page_printer({ name: printer.name }),
							m.test_page_time({ time: isoOf(now) }),
						]),
					},
					db,
				);
				return { jobId: jobIdOf };
			},
		});

		// The library API: other plugins print through these, for the user they act for.
		return exportsFor((caller): PrinterExports => ({
			printDocument: (input) =>
				queueProtocol(caller, {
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
			printPdf: async ({ document, name, printerId: requested, options }) => {
				const asked = requester();
				if (!isPdf(document)) throw new TypeError("The document is not a PDF");
				const { settings, user, printer } = await printerFor(requested);
				return queueNew({
					sender: caller,
					...asked,
					printer,
					jobName: name,
					options: optionsFor(
						printer,
						settings.maxCopies,
						{ copies: user.copies },
						options,
					),
					document,
				});
			},
			jobStatus: async (id) => {
				const row = await jobRow(deps(), id);
				if (row === undefined) return undefined;
				const { kind, id: userId } = ctx.actor();
				const own = kind === "user" && row.requestedBy === userId;
				if (!own && kind !== "system") return undefined;
				return {
					state: row.state as PrintJobState,
					...(row.lastError === null ? {} : { error: row.lastError }),
				};
			},
			listPrinters: printersFor,
			canPrint: () => ctx.permissions.allows({ permission: PRINT_PERMISSION }),
			registerTransport: (transport) => transports.register(caller, transport),
		}));
	},
});
