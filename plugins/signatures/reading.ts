/*
 * What each reader sees of the signatures. Whoever may read a published protocol sees who signed it and which role is
 * missing. Only readers of the internal parts learn the checksum of the complete version, and what became void.
 */
import type { PluginDb, ServerContext } from "@tingbok/plugin-sdk";
import { and, asc, inArray, isNotNull, isNull } from "drizzle-orm";
import type { ProtocolView } from "./actions.ts";
import { isCurrent, type Requests } from "./requests.ts";
import { type Request, request, type Signature, signature } from "./schema.ts";
import type { Signing } from "./signing.ts";
import { instantText, wallTime } from "./times.ts";
import { LIST_MAX, type State } from "./types.ts";

export function createReading(
	ctx: ServerContext,
	{ requests, signing }: { requests: Requests; signing: Signing },
) {
	/** The request of a published protocol whoever asks may read. */
	const find = async (
		db: PluginDb,
		protocolId: string,
	): Promise<Request | undefined> => {
		const row = await requests.active(db, protocolId);
		return row !== undefined &&
			isCurrent(row, await ctx.protocols.get(protocolId))
			? row
			: undefined;
	};

	const stateOf = async (row: Request): Promise<State> =>
		row.signedAt !== null
			? "signed"
			: (await requests.isApproved(row))
				? "open"
				: "waiting";

	const zoneOf = ({ protocolId, typeId }: Request) =>
		ctx.time.getTimezone({ protocolId, typeId });

	const shown = (
		{ name, at }: Signature,
		timeZone: string,
	): { name?: string; at: string } => ({
		...(name === null ? {} : { name }),
		at: wallTime(at, timeZone),
	});

	const viewOf = async (db: PluginDb, row: Request): Promise<ProtocolView> => {
		const signed = await requests.signaturesOf(db, row.id);
		const timeZone = await zoneOf(row);
		const mayRead = await signing.mayReadAll(row.protocolId);
		const personId = await signing.ownPerson();
		const own =
			personId === undefined
				? []
				: await signing.rolesFor(
						row,
						signed,
						personId,
						signing.membership(personId),
					);
		const until =
			own.length === 0 ? undefined : await ctx.auth.confirmedUntil();
		return {
			requestId: row.id,
			state: await stateOf(row),
			level: row.level,
			timeZone,
			roles: row.roles.map(({ id, name }) => {
				const given = signed.find(({ roleId }) => roleId === id);
				return {
					id,
					name,
					...(given === undefined ? {} : { signature: shown(given, timeZone) }),
				};
			}),
			publicHash: row.publicHash,
			...(mayRead && row.internalHash !== null
				? { internalHash: row.internalHash }
				: {}),
			...(own.length === 0
				? {}
				: {
						own: {
							roles: own.map(({ id }) => id),
							mayRead,
							...(until === undefined
								? {}
								: { confirmedUntil: wallTime(instantText(until), timeZone) }),
						},
					}),
		};
	};

	/** What a protocol was signed with before its publication ended. */
	const voidedOf = async (db: PluginDb, protocolId: string) => {
		const row = await requests.lastVoid(db, protocolId);
		if (row === undefined) return undefined;
		const timeZone = await zoneOf(row);
		return {
			at: wallTime(row.voidedAt!, timeZone),
			signatures: (await requests.signaturesOf(db, row.id)).map((given) => ({
				role: row.roles.find(({ id }) => id === given.roleId)!.name,
				...shown(given, timeZone),
			})),
		};
	};

	/** The protocols whoever is signed in can sign now. */
	const waitingFor = async (db: PluginDb) => {
		const personId = await signing.ownPerson();
		if (personId === undefined) return { protocols: [], more: false };
		const isIn = signing.membership(personId);
		const open = await db
			.select()
			.from(request)
			.where(
				and(
					isNull(request.voidedAt),
					isNull(request.signedAt),
					isNotNull(request.openedAt),
				),
			)
			.orderBy(asc(request.openedAt), asc(request.id));
		const given = await db
			.select()
			.from(signature)
			.where(
				inArray(
					signature.requestId,
					open.map(({ id }) => id),
				),
			);
		const protocols = [];
		for (const row of open) {
			const signed = given.filter(({ requestId }) => requestId === row.id);
			const roles = await signing.rolesFor(row, signed, personId, isIn);
			if (roles.length === 0) continue;
			const summary = await ctx.protocols.get(row.protocolId);
			if (
				!isCurrent(row, summary) ||
				!(await signing.mayReadAll(row.protocolId)) ||
				!(await requests.isApproved(row))
			) {
				continue;
			}
			if (protocols.length === LIST_MAX) return { protocols, more: true };
			protocols.push({
				slug: summary.slug,
				typeName: row.typeName,
				date: row.date,
				roles: roles.map(({ name }) => name),
				since: wallTime(row.openedAt!, await zoneOf(row)).slice(0, 10),
			});
		}
		return { protocols, more: false };
	};

	return { find, stateOf, viewOf, voidedOf, waitingFor, zoneOf };
}
export type Reading = ReturnType<typeof createReading>;
