/*
 * The permission resources of an id that a caller names: a protocol or a meeting type, loaded for the
 * policy. An id that is not a UUID names nothing (the caller gets the refusal of an unknown resource).
 */
import type { Database } from "../db/client.ts";
import { protocolRefOf } from "../protocol-access/access.ts";
import type { ProtocolRef, TypeRef } from "./types.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether a text a caller named is an id at all: the database refuses to compare anything else. */
export const isUuid = (id: string): boolean => UUID.test(id);

/** A meeting type's reference for the policy, or `undefined` when there is no such type. */
export async function typeRefById(
	database: Database,
	typeId: string,
): Promise<TypeRef | undefined> {
	if (!isUuid(typeId)) return undefined;
	const row = await database.query.meetingType.findFirst({
		columns: { id: true },
		where: { id: typeId },
	});
	return row === undefined ? undefined : { kind: "type", id: row.id };
}

/** A protocol's reference for the policy, or `undefined` when there is no such protocol. */
export async function protocolRefById(
	database: Database,
	protocolId: string,
): Promise<ProtocolRef | undefined> {
	if (!isUuid(protocolId)) return undefined;
	return protocolRefOf(database, protocolId);
}

/** The loaders a plugin action's resource check uses, on the instance's database. */
export function resourceRefsOf(database: () => Database) {
	return {
		protocolRef: (protocolId: string) =>
			protocolRefById(database(), protocolId),
		meetingTypeRef: (typeId: string) => typeRefById(database(), typeId),
	};
}
