import type { HookSpec, I18nKey, PluginId } from "@tingbok/plugin-sdk";
import type { OptionChoice, PrintOptions } from "./options.ts";
import type { PrintJobState } from "./states.ts";

export type { OptionChoice, PrintOptions } from "./options.ts";
export type { PrintJobState } from "./states.ts";

/** A printer a caller may choose: its id, its name, and whether it is the instance's default. */
export type PrinterChoice = { id: string; name: string; isDefault: boolean };

/** The document to print: a protocol's version (public by default), or one of its blocks. */
export type PrintSource = {
	protocolId: string;
	version?: "public" | "internal";
	blockRef?: string;
};

/** A job as it goes to a printer. */
export type OutgoingPrint = {
	/** The same for every attempt, so a service can recognise a repeated one. */
	jobId: string;
	/** What the settings of the printer hold as its address; empty for a transport that asks for none. */
	address: string;
	jobName: string;
	/** The user who asked; absent for a job a plugin queued as the system. */
	requestedBy?: string;
	options: PrintOptions;
	/** The PDF. */
	document: Uint8Array;
};

/** What a printer reports about a job it accepted. */
export type PrintProgress = "printing" | "completed" | "aborted" | "canceled";

/** What became of sending a job. */
export type PrintOutcome =
	/** The printer accepted it; `handle` names it when `status` is asked. */
	| { state: "printing"; handle: string }
	/** It is over already. A service that cannot be asked later answers `completed` once it took the job over. */
	| { state: Exclude<PrintProgress, "printing">; handle?: string }
	/** The printer does not take the job: it fails with the reason. */
	| { state: "refused"; reason: string }
	/** Nothing reached the printer, so sending again is safe: tried again later, six times in all. */
	| { state: "unreachable"; reason: string };

/**
 * A way to reach printers other than IPP, such as the web API of a print service. An administrator chooses it for
 * each printer.
 */
export interface PrintTransport {
	/** Lower-case words; the key of the transport is `<pluginId>/<id>`. */
	id: string;
	/** Its name in the settings, a message of the plugin. */
	label: I18nKey;
	/** The label of a text the settings ask for with each printer, such as its number at the service. */
	address?: I18nKey;
	/**
	 * Sends the job, at system level. When it rejects, nobody knows whether the job was printed: the job ends as
	 * unknown and is never sent again by itself. Give up after a minute at most.
	 */
	send(job: OutgoingPrint): Promise<PrintOutcome>;
	/** Where an accepted job stands. It is asked every 30 seconds for a day; a rejection is asked again. */
	status?(job: {
		jobId: string;
		address: string;
		requestedBy?: string;
		handle: string;
	}): Promise<PrintProgress>;
	/** The state of the printer in a few words, for "Test connection"; undefined when it does not answer. */
	test?(address: string): Promise<string | undefined>;
}

/** The library API of `builtin:printer`, for other plugins (motions print through it). */
export interface PrinterExports {
	/**
	 * Queues the document on the chosen printer (the default when none is named) for the signed-in user the code
	 * acts for, or for nobody at system level, and returns the job's id. Refused when the user may not print there,
	 * or the printer is unknown to them.
	 */
	printDocument(input: {
		source: PrintSource;
		printerId?: string;
		options?: OptionChoice;
	}): Promise<string>;
	/**
	 * Queues any PDF, with the same checks as `printDocument`. The calling plugin answers for what the document
	 * holds. The job appears in the user's list under `name`, and cannot be printed again from there.
	 */
	printPdf(input: {
		document: Uint8Array;
		name: string;
		printerId?: string;
		options?: OptionChoice;
	}): Promise<string>;
	/**
	 * Where a job stands, and why it was not printed. A user sees only the jobs they asked for; undefined for any
	 * other one.
	 */
	jobStatus(
		jobId: string,
	): Promise<{ state: PrintJobState; error?: string } | undefined>;
	/** The printers whoever the code acts for may print on. Printers their groups exclude are left out. */
	listPrinters(): Promise<PrinterChoice[]>;
	/** Whether they may print at all (`builtin:printer.print`). */
	canPrint(): Promise<boolean>;
	/** Adds a way to reach printers. Call it with `ctx.plugins.extend` in your setup. */
	registerTransport(transport: PrintTransport): void;
}

/**
 * A new job as `job.before-queue` shows it, before it is stored. A handler may patch the name, the options and the
 * document, which stays a PDF, or refuse the job with a reason the user reads.
 */
export interface PrintBeforeQueue {
	/** The plugin that prints: `builtin:printer` for the print dialog and the test page. */
	readonly sender: PluginId;
	readonly printerId: string;
	/** The protocol, its version and the block, when one is printed. */
	readonly protocolId?: string;
	readonly version?: "public" | "internal";
	readonly blockRef?: string;
	/** The user who asked; absent for a job of the system. */
	readonly requestedBy?: string;
	jobName: string;
	options: PrintOptions;
	document: Uint8Array;
}

/** A job that reached its last state. */
export interface PrintJobEnded {
	jobId: string;
	state: PrintJobState;
	protocolId?: string;
}

declare module "@tingbok/plugin-sdk" {
	interface PluginExports {
		"builtin:printer": PrinterExports;
	}
	interface PluginHookPoints {
		"builtin:printer/job.before-queue": HookSpec<PrintBeforeQueue, "before">;
		"builtin:printer/job.queued": HookSpec<{ jobId: string }, "after">;
	}
	interface PluginEvents {
		"builtin:printer/job.completed": PrintJobEnded;
		"builtin:printer/job.failed": PrintJobEnded;
	}
}
