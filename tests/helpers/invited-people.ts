/* The calendar's view of the people directory, for tests that run its jobs without the people plugin. */
import type { InvitedPeople } from "../../src/plugins/builtin/calendar/attendees.ts";

/** No directory: nobody is known, has an account or can be written to. */
export const nobody: InvitedPeople = {
	person: async () => undefined,
	userOf: async () => undefined,
	personOf: async () => undefined,
	addressesOf: async () => new Map(),
};
