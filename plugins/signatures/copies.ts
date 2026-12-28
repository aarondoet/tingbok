/*
 * The signed copies in the plugin's storage: one of the public PDF, and one of the complete one when there is one. Each
 * is made once, when the last role has signed, and then stays the same file.
 */
import type { PluginDb, ServerContext, Storage } from "@tingbok/plugin-sdk";
import { eq } from "drizzle-orm";
import { type Requests, sha256 } from "./requests.ts";
import { type Request, request } from "./schema.ts";
import { signedCopy } from "./signed-copy.ts";
import { wallTime } from "./times.ts";
import { type Version, VERSIONS } from "./types.ts";

const copyKey = (requestId: string, version: Version): string =>
	`copies/${requestId}/${version}.pdf`;

export async function removeCopies(
	storage: Pick<Storage, "delete">,
	requestId: string,
): Promise<void> {
	for (const version of VERSIONS) {
		await storage.delete(copyKey(requestId, version));
	}
}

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
		{ id }: Pick<Request, "id">,
		version: Version,
	): Promise<Uint8Array | undefined> => {
		const key = copyKey(id, version);
		const kept = await ctx.storage.get(key);
		if (kept !== undefined) return kept;
		const [row] = await tx
			.select()
			.from(request)
			.where(eq(request.id, id))
			.for("update");
		if (
			row === undefined ||
			row.signedAt === null ||
			(version === "internal" && row.internalHash === null)
		) {
			return undefined;
		}
		const other = await ctx.storage.get(key);
		if (other !== undefined) return other;
		const made = await make(tx, row, version);
		await ctx.storage.put(key, made, { contentType: "application/pdf" });
		return made;
	};

	return { copyOf };
}
