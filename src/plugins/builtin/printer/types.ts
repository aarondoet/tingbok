import type { OptionChoice } from "./options.ts";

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
	 * Queues the document for the signed-in user the code acts for on the chosen printer (the default when none is named) and
	 * returns the job's id. Refused when the user may not print there, or the printer is unknown to them.
	 */
	printDocument(input: {
		source: PrintSource;
		printerId?: string;
		options?: OptionChoice;
	}): Promise<string>;
	/** The printers whoever the code acts for may print on. Printers their groups exclude are left out. */
	listPrinters(): Promise<PrinterChoice[]>;
	/** Whether they may print at all (`builtin:printer.print`). */
	canPrint(): Promise<boolean>;
}

declare module "@tingbok/plugin-sdk" {
	interface PluginExports {
		"builtin:printer": PrinterExports;
	}
}
