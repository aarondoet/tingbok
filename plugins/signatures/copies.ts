/*
 * The signed copies in the plugin's storage: one of the public PDF, and one of the complete one when there is one. With
 * simple signatures each is made once, when the last role has signed. Signatures with certificates are in the copies
 * themselves, so `certificates.ts` makes those, one for each signature. Either way, the finished file stays the same.
 */
import type { PluginDb, ServerContext } from "@tingbok/plugin-sdk";
import { eq } from "drizzle-orm";
import { copyKey, versionsOf } from "./files.ts";
import { type Requests, sha256 } from "./requests.ts";
import { type Request, request } from "./schema.ts";
import { signedCopy } from "./signed-copy.ts";
import { wallTime } from "./times.ts";
import type { Version } from "./types.ts";

/** The published file has gone or is not the one that was signed. */
export class SignedFileError extends Error {}

export function createCopies(
	ctx: Pick<ServerContext, "storage" | "time">,
	requests: Requests,
) {
	const make = async (
		db: PluginDb,
		row: Request,
		version: Version,
	): Promise<Uint8Array> => {
		const internal = { version: "internal", hash: row.internalHash! } as const;
		const inPublic = { version: "public", hash: row.publicHash } as const;
		const published = await requests.stored(row.protocolId, version);
		const { hash } = version === "public" ? inPublic : internal;
		if (published === undefined || sha256(published) !== hash) {
			throw new SignedFileError("The published PDF is not the signed one");
		}
		const { protocolId, typeId, typeName, date } = row;
		const timeZone = await ctx.time.getTimezone({ protocolId, typeId });
		const signed = await requests.signaturesOf(db, row.id);
		return signedCopy({
			published,
			// The public copy does not tell that there is a complete version.
			hashes: version === "public" ? [inPublic] : [internal, inPublic],
			typeName,
			date,
			timeZone,
			signatures: row.roles.map(({ id, name: role }) => {
				const { name, at } = signed.find(({ roleId }) => roleId === id)!;
				return { role, name, at: wallTime(at, timeZone) };
			}),
		});
	};

	/**
	 * The signed copy of a protocol that everybody has signed; undefined for a version it does not have. `tx` is a
	 * transaction: the lock keeps two instances from making two different files.
	 */
	const copyOf = async (
		tx: PluginDb,
		found: Request,
		version: Version,
	): Promise<Uint8Array | undefined> => {
		if (found.signedAt === null || !versionsOf(found).includes(version)) {
			return undefined;
		}
		const { id } = found;
		const key = copyKey(found, version);
		const kept = await ctx.storage.get(key);
		if (kept !== undefined) return kept;
		if (found.level === "advanced") {
			throw new SignedFileError("The signed PDF is missing");
		}
		const [row] = await tx
			.select()
			.from(request)
			.where(eq(request.id, id))
			.for("update");
		// Its data was deleted at this moment.
		if (row === undefined) return undefined;
		const other = await ctx.storage.get(key);
		if (other !== undefined) return other;
		const made = await make(tx, row, version);
		await ctx.storage.put(key, made, { contentType: "application/pdf" });
		return made;
	};

	return { copyOf };
}
