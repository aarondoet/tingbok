/**
 * CalDAV server for calendar tests: Radicale in a container with one user and an empty calendar.
 * Stub: implemented together with the calendar plugin.
 */
export type Radicale = {
	/** The calendar collection URL. */
	calendarUrl: string;
	credentials: { username: string; password: string };
	stop(): Promise<void>;
};

export async function startRadicale(): Promise<Radicale> {
	throw new Error(
		"The Radicale fixture is not available yet; it arrives with the calendar plugin.",
	);
}
