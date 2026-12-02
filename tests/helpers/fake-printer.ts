/**
 * Fake IPP printer for printing tests: CUPS' `ippeveprinter` in a container, which accepts
 * Get-Printer-Attributes, Validate-Job, Print-Job and Get-Job-Attributes.
 * Stub: implemented together with the in-repo IPP encoder (printer plugin).
 */
export type FakePrinter = {
	/** The printer URI, e.g. `ipp://127.0.0.1:8631/ipp/print`. */
	uri: string;
	/** The documents received so far. */
	jobs(): Promise<{ id: number; name: string; format: string }[]>;
	stop(): Promise<void>;
};

export async function startFakePrinter(): Promise<FakePrinter> {
	throw new Error(
		"The fake IPP printer is not available yet; it arrives with the printer plugin.",
	);
}
