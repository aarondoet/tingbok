/*
 * The CalDAV operations of the calendar plugin, over `tsdav` (ADR 0001). Every request goes through the
 * plugin's guarded `ctx.http.fetch`, so the account's server is checked like every outgoing address, and the
 * library sends the basic credentials. The functions return the answer's status (and ETag) and never decide
 * what a status means: the push and the discovery do that.
 */
import {
	createAccount,
	createCalendarObject,
	deleteCalendarObject,
	getBasicAuthHeaders,
	propfind,
	updateCalendarObject,
} from "tsdav";

/** The connection of one account: its server, its user and the password (opened for this request). */
export interface DavConnection {
	serverUrl: string;
	username: string;
	password: string;
	/** The guarded request function (`ctx.http.fetch`). */
	fetch(url: string, init?: RequestInit): Promise<Response>;
}

/** A calendar of an account as the server reports it. */
export interface DiscoveredCalendar {
	/** The calendar's absolute URL on the server. */
	href: string;
	displayName: string;
	ctag?: string;
}

/** The answer of one write: its status and, when the server sent one, its ETag. */
export interface WriteAnswer {
	status: number;
	etag?: string;
}

/** The request function as the library takes it. */
function fetchOf(connection: DavConnection): typeof fetch {
	return ((input: RequestInfo | URL, init?: RequestInit) =>
		connection.fetch(
			String(input instanceof Request ? input.url : input),
			init,
		)) as typeof fetch;
}

/** The headers every request carries: the account's basic credentials. */
function authOf(connection: DavConnection): Record<string, string> {
	return getBasicAuthHeaders({
		username: connection.username,
		password: connection.password,
	});
}

/**
 * Lists the calendars of an account (discovery through `.well-known`, the principal and the home set). The
 * result keeps the calendars that hold events; a server that reports none gives an empty list.
 */
export async function discoverCalendars(
	connection: DavConnection,
): Promise<DiscoveredCalendar[]> {
	const account = await createAccount({
		account: {
			serverUrl: connection.serverUrl,
			accountType: "caldav",
			credentials: {
				username: connection.username,
				password: connection.password,
			},
		},
		headers: authOf(connection),
		loadCollections: true,
		loadObjects: false,
		fetch: fetchOf(connection),
	});
	return (account.calendars ?? [])
		.filter(
			(calendar) =>
				calendar.components === undefined ||
				calendar.components.includes("VEVENT"),
		)
		.map((calendar) => ({
			href: calendar.url,
			displayName:
				typeof calendar.displayName === "string" && calendar.displayName !== ""
					? calendar.displayName
					: calendar.url,
			...(typeof calendar.ctag === "string" ? { ctag: calendar.ctag } : {}),
		}));
}

/** The ETag of an object (or undefined when the object does not exist, or the server sends none). */
export async function currentEtag(
	connection: DavConnection,
	href: string,
): Promise<string | undefined> {
	try {
		const [response] = await propfind({
			url: href,
			props: { getetag: {} },
			depth: "0",
			headers: authOf(connection),
			fetch: fetchOf(connection),
		});
		const etag = response?.props?.getetag;
		return typeof etag === "string" && etag !== "" ? etag : undefined;
	} catch (error) {
		if (isNotFound(error)) return undefined;
		throw error;
	}
}

/** Whether a library error says the object is not there (a 404 answer). */
function isNotFound(error: unknown): boolean {
	return (error as { status?: unknown } | undefined)?.status === 404;
}

/** The answer of a write, with its ETag (asked for when the answer carries none). */
async function answerOf(
	connection: DavConnection,
	href: string,
	response: Response,
): Promise<WriteAnswer> {
	const etag = response.headers.get("etag") ?? undefined;
	if (etag !== undefined || response.status >= 300) {
		return {
			status: response.status,
			...(etag === undefined ? {} : { etag }),
		};
	}
	const fetched = await currentEtag(connection, href);
	return {
		status: response.status,
		...(fetched === undefined ? {} : { etag: fetched }),
	};
}

/** Creates an object in a calendar, only if no object of that name exists (`If-None-Match: *`). */
export async function createObject(
	connection: DavConnection,
	calendarHref: string,
	filename: string,
	iCalString: string,
): Promise<WriteAnswer & { href: string }> {
	const href = new URL(filename, calendarHref).toString();
	const response = await createCalendarObject({
		calendar: { url: calendarHref } as never,
		iCalString,
		filename,
		headers: authOf(connection),
		fetch: fetchOf(connection),
	});
	return { href, ...(await answerOf(connection, href, response)) };
}

/** Updates an object in place, only if its ETag still matches (`If-Match`). */
export async function updateObject(
	connection: DavConnection,
	href: string,
	etag: string,
	iCalString: string,
): Promise<WriteAnswer> {
	const response = await updateCalendarObject({
		calendarObject: { url: href, etag, data: iCalString } as never,
		headers: authOf(connection),
		fetch: fetchOf(connection),
	});
	return answerOf(connection, href, response);
}

/** Deletes an object, only if its ETag still matches when one is given. */
export async function deleteObject(
	connection: DavConnection,
	href: string,
	etag: string | undefined,
): Promise<WriteAnswer> {
	const response = await deleteCalendarObject({
		calendarObject: {
			url: href,
			...(etag === undefined ? {} : { etag }),
		} as never,
		headers: authOf(connection),
		fetch: fetchOf(connection),
	});
	return { status: response.status };
}
