import type { OptionChoice } from "./options.ts";

/** An actor as a plugin names it: a user (by id), a token, the system or nobody. */
export type PrinterActor = {
	kind: "user" | "token" | "system" | "anonymous";
	id?: string;
};

/** A printer a caller may choose: its id, its name, and whether it is the instance's default. */
export type PrinterChoice = { id: string; name: string; isDefault: boolean };

/** The document to print: a protocol's version (public by default), or one of its blocks. */
export type PrintSource = {
	protocolId: string;
	version?: "public" | "internal";
	blockRef?: string;
};

/** The library API of `builtin:printer`, for other plugins (motions print through it). */
export interface PrinterExports {
	/**
	 * Queues the document for a signed-in user on the chosen printer (the default when none is named) and
	 * returns the job's id. Refused when the user may not print there, or the printer is unknown to them.
	 */
	printDocument(
		input: { source: PrintSource; printerId?: string; options?: OptionChoice },
		actor: PrinterActor,
	): Promise<string>;
	/** The printers the actor may print on. Printers the actor's groups exclude are left out. */
	listPrinters(actor: PrinterActor): Promise<PrinterChoice[]>;
	/** Whether the actor may print at all (`builtin:printer.print`). */
	canPrint(actor: PrinterActor): Promise<boolean>;
}

declare module "@tingbok/plugin-sdk" {
	interface PluginExports {
		"builtin:printer": PrinterExports;
	}
}
