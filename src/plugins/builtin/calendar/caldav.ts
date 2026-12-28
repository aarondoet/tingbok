/*
 * CalDAV as a calendar service (`CalendarProvider`), the one the plugin brings itself, over the operations in `dav.ts`.
 *
 * Reading: the change set comes from `sync-collection` with the calendar's sync token. A server without it, or one
 * that refuses the token, is answered with a full listing of the ETags (PROPFIND, depth 1), compared with the known
 * ones.
 *
 * Writing is idempotent and converges on retry: a create that finds the object refetches its ETag and updates it, an
 * update that fails its ETag check overwrites the newer calendar-side version (Q19: the app's version wins at its next
 * change), and a 404 on update recreates the object.
 */
import { createHash } from "node:crypto";
import { propfind, syncCollection } from "tsdav";
import { ActionAbort } from "@tingbok/plugin-sdk";
import {
	authOf,
	connectionReason,
	createObject,
	currentCopy,
	currentEtag,
	type DavConnection,
	deleteObject,
	discoverCalendars,
	fetchOf,
	updateObject,
} from "./dav.ts";
import { m } from "./i18n.gen.js";
import type { CalendarAccountData, CalendarProvider } from "./types.ts";

/** One object the server holds: its absolute URL, its ETag and its iCalendar text. */
export interface PulledObject {
	href: string;
	etag: string | null;
	data: string;
}

/**
 * What changed in a calendar. A full answer (`listed`) names every object of the calendar. `syncToken` is the token
 * the server gave, when it gave one.
 */
export interface DavChanges {
	changed: PulledObject[];
	removed: string[];
	listed?: string[];
	syncToken?: string;
}

/** The text of a DAV property (tsdav gives a property's text as a string). */
export function textOf(value: unknown): string | undefined {
	return typeof value === "string" ? value : undefined;
}

/** The sync token of a `sync-collection` answer: tsdav keeps the whole multistatus with each response. */
export function tokenOf(responses: { raw?: unknown }[]): string | undefined {
	for (const response of responses) {
		const multistatus = (
			response.raw as { multistatus?: { syncToken?: unknown } } | undefined
		)?.multistatus;
		const token = textOf(multistatus?.syncToken);
		if (token !== undefined && token !== "") return token;
	}
	return undefined;
}

/** A DAV href as an absolute URL, relative to the calendar's address. */
function absoluteOf(href: string, calendarHref: string): string {
	return new URL(href, calendarHref).toString();
}

/** Whether an absolute URL names a member of the calendar (an object, not the collection itself). */
function isMember(href: string, calendarHref: string): boolean {
	return !href.endsWith("/") && href !== calendarHref;
}

/** Downloads the text of the given objects, one GET each. An object that vanished meanwhile is left out. */
export async function download(
	connection: DavConnection,
	hrefs: string[],
	etags: Map<string, string | null>,
): Promise<PulledObject[]> {
	const out: PulledObject[] = [];
	for (const href of hrefs) {
		const data = await currentCopy(connection, href);
		if (data !== null) out.push({ href, etag: etags.get(href) ?? null, data });
	}
	return out;
}

/**
 * Asks the server what changed since `syncToken` (or for everything, without one), and downloads the changed objects.
 * `known` maps each URL the mirror holds to its ETag; it drives the listing fallback.
 */
export async function fetchChanges(
	connection: DavConnection,
	calendarHref: string,
	syncToken: string | null,
	known: Map<string, string | null>,
): Promise<DavChanges> {
	const fetch = fetchOf(connection);
	const headers = authOf(connection);
	// The attempts: with the stored token, then (when the server refuses it) without one, which is a full sync.
	const attempts: (string | undefined)[] =
		syncToken === null ? [undefined] : [syncToken, undefined];
	for (const attempt of attempts) {
		let responses: Awaited<ReturnType<typeof syncCollection>>;
		try {
			responses = await syncCollection({
				url: calendarHref,
				props: { getetag: {} },
				syncLevel: 1,
				...(attempt === undefined ? {} : { syncToken: attempt }),
				headers,
				fetch,
			});
		} catch {
			continue;
		}
		if (
			responses.some(
				(response) => response.status >= 400 && response.status !== 404,
			)
		) {
			continue;
		}
		const etags = new Map<string, string | null>();
		const changedHrefs: string[] = [];
		const removed: string[] = [];
		for (const response of responses) {
			if (response.href === undefined) continue;
			const href = absoluteOf(response.href, calendarHref);
			if (!isMember(href, calendarHref)) continue;
			if (response.status === 404) {
				removed.push(href);
				continue;
			}
			etags.set(href, textOf(response.props?.getetag) ?? null);
			changedHrefs.push(href);
		}
		// A full answer (no token asked) lists every member, so the mirror keeps nothing the server did not list.
		const full = attempt === undefined;
		const token = tokenOf(responses);
		return {
			changed: await download(connection, changedHrefs, etags),
			removed,
			...(full ? { listed: changedHrefs } : {}),
			...(token === undefined ? {} : { syncToken: token }),
		};
	}
	return listingAnswer(connection, calendarHref, known);
}

/**
 * The fallback for a server without `sync-collection`: every member and its ETag (PROPFIND, depth 1), compared with
 * the mirror's ETags. A member with a new ETag, or none known, is downloaded; a known URL that is gone is removed.
 */
async function listingAnswer(
	connection: DavConnection,
	calendarHref: string,
	known: Map<string, string | null>,
): Promise<DavChanges> {
	const answers = await propfind({
		url: calendarHref,
		props: { getetag: {} },
		depth: "1",
		headers: authOf(connection),
		fetch: fetchOf(connection),
	});
	const etags = new Map<string, string | null>();
	for (const response of answers) {
		if (response.href === undefined) continue;
		const href = absoluteOf(response.href, calendarHref);
		if (!isMember(href, calendarHref)) continue;
		etags.set(href, textOf(response.props?.getetag) ?? null);
	}
	const changedHrefs = [...etags.keys()].filter(
		(href) => !known.has(href) || known.get(href) !== etags.get(href),
	);
	return {
		changed: await download(connection, changedHrefs, etags),
		removed: [...known.keys()].filter((href) => !etags.has(href)),
		listed: [...etags.keys()],
	};
}

/** A write the server refused (its status is in the message). */
export class PushError extends Error {
	override name = "PushError";
	readonly status: number;

	constructor(status: number, action: string) {
		super(`The calendar server refused the ${action} (HTTP ${status})`);
		this.status = status;
	}
}

/** A status of the 2xx range. */
function succeeded(status: number): boolean {
	return status >= 200 && status < 300;
}

/**
 * The file name of a new object: the SHA-256 of its UID, as `.ics`. A UID holds a source key, which has `/` and
 * `:`; a server reads an encoded `/` (`%2F`) as a path separator and refuses the write, so the name is a hash.
 * It is the same for every write of the UID, so one event has one object.
 */
export function filenameFor(uid: string): string {
	return `${createHash("sha256").update(uid, "utf8").digest("hex")}.ics`;
}

/**
 * Writes the calendar text: updates the object when the link knows it (refetching the ETag on a conflict and
 * overwriting), and creates it otherwise (if it turns out to exist, the same update runs). Returns the object's
 * address and ETag, and whether a copy changed in the calendar was overwritten (a conflict on the update or the
 * create).
 */
export async function putEvent(
	connection: DavConnection,
	target: {
		calendarHref: string;
		filename: string;
		href?: string | null;
		etag?: string | null;
	},
	iCalString: string,
): Promise<{ href: string; etag: string | null; overwritten: boolean }> {
	if (target.href) {
		const known = target.href;
		const first =
			target.etag !== undefined && target.etag !== null
				? await updateObject(connection, known, target.etag, iCalString)
				: undefined;
		if (first !== undefined && succeeded(first.status)) {
			return { href: known, etag: first.etag, overwritten: false };
		}
		if (first === undefined || first.status === 412 || first.status === 404) {
			// A conflict means the copy changed since the link was written, unless it already holds this text (an
			// earlier attempt of this push wrote it and then stopped before it stored the new ETag).
			const changed =
				first?.status === 412 &&
				(await currentCopy(connection, known)) !== iCalString;
			const current = await currentEtag(connection, known);
			if (current !== null) {
				const again = await updateObject(
					connection,
					known,
					current,
					iCalString,
				);
				if (succeeded(again.status)) {
					return { href: known, etag: again.etag, overwritten: changed };
				}
			}
		} else {
			throw new PushError(first.status, "update");
		}
	}
	const created = await createObject(
		connection,
		target.calendarHref,
		target.filename,
		iCalString,
	);
	if (succeeded(created.status)) {
		return { href: created.href, etag: created.etag, overwritten: false };
	}
	if (created.status === 412) {
		const changed =
			(await currentCopy(connection, created.href)) !== iCalString;
		const current = await currentEtag(connection, created.href);
		if (current !== null) {
			const updated = await updateObject(
				connection,
				created.href,
				current,
				iCalString,
			);
			if (succeeded(updated.status)) {
				return {
					href: created.href,
					etag: updated.etag,
					overwritten: changed,
				};
			}
		}
	}
	throw new PushError(created.status, "create");
}

/** Removes an object: with its ETag, and again without it when the server reports a conflict. */
export async function removeObject(
	connection: DavConnection,
	href: string,
	etag: string | null,
): Promise<void> {
	let answer = await deleteObject(connection, href, etag);
	if (answer.status === 412) {
		const current = await currentEtag(connection, href);
		if (current === null) return;
		answer = await deleteObject(connection, href, current);
	}
	if (!succeeded(answer.status) && answer.status !== 404) {
		throw new PushError(answer.status, "delete");
	}
}

/** The version of an object as the app stores it: its ETag, when the server gave one. */
const versionOf = (etag: string | null) =>
	etag === null ? {} : { version: etag };

/** The CalDAV service. `fetch` is the guarded request function (`ctx.http.fetch`). */
export function caldavProvider(
	fetch: DavConnection["fetch"],
): CalendarProvider {
	const connectionOf = ({
		values,
		secrets,
	}: CalendarAccountData): DavConnection => ({
		serverUrl: values["serverUrl"]!,
		username: values["username"]!,
		password: secrets["password"]!,
		fetch,
	});
	return {
		id: "caldav",
		label: m.service_caldav,
		fields: [
			{
				id: "serverUrl",
				label: m.account_server,
				hint: m.account_server_hint,
				type: "url",
			},
			{ id: "username", label: m.account_username },
			{ id: "password", label: m.account_password, type: "secret" },
		],
		async calendars(account) {
			try {
				return (await discoverCalendars(connectionOf(account))).map(
					({ href, displayName }) => ({ id: href, name: displayName }),
				);
			} catch (error) {
				throw new ActionAbort(connectionReason(error), { cause: error });
			}
		},
		async changes(account, { calendarId, cursor, known }) {
			const { changed, removed, listed, syncToken } = await fetchChanges(
				connectionOf(account),
				calendarId,
				cursor ?? null,
				new Map([...known].map(([id, version]) => [id, version ?? null])),
			);
			return {
				changed: changed.map(({ href, etag, data }) => ({
					id: href,
					...versionOf(etag),
					ics: data,
				})),
				removed,
				...(listed === undefined ? {} : { all: listed }),
				...(syncToken === undefined ? {} : { cursor: syncToken }),
			};
		},
		async write(account, { calendarId, id, version, uid, ics }) {
			const { href, etag, overwritten } = await putEvent(
				connectionOf(account),
				{
					calendarHref: calendarId,
					filename: filenameFor(uid),
					href: id ?? null,
					etag: version ?? null,
				},
				ics,
			);
			return { id: href, ...versionOf(etag), overwritten };
		},
		async remove(account, { id, version }) {
			await removeObject(connectionOf(account), id, version ?? null);
		},
	};
}
