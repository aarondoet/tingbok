/*
 * The public page of a published protocol (`/p/<type short name>/<slug>`). It always shows the
 * public version to an anonymous reader, whoever is signed in, so the page is the same for everyone
 * and can be cached. A protocol is public only when it is published and its type allows anonymous
 * reading; everything else, and a type name that does not match, is "not found".
 */
import type { OutlineItem } from "#lib/protocols/outline.ts";
import type { Database } from "../db/client.ts";
import type { Policy } from "../permissions/policy.ts";
import type { Actor } from "../permissions/types.ts";
import {
	readProtocolText,
	type ProtocolAccessDeps,
} from "../protocol-access/index.ts";
import { dateTextOf } from "./list.ts";

const ANONYMOUS: Actor = { kind: "anonymous" };

export type PublicProtocolDeps = {
	database: Database;
	access: ProtocolAccessDeps;
	policy: Policy;
	/** Turns the public text into the outline the page shows. */
	outline: (text: string) => OutlineItem[];
};

/** What the public page shows. Nothing about internal parts, versions, people or editing. */
export type PublicProtocol = {
	slug: string;
	/** The canonical (lower case) type segment of the URL. */
	type: string;
	typeName: string;
	date: string;
	outline: OutlineItem[];
};

/**
 * The protocol behind a public URL, or `undefined` when there is none: the slug is unknown, the type
 * does not match, the protocol is not published, or its type does not allow anonymous reading.
 */
export async function findPublicProtocol(
	deps: Pick<PublicProtocolDeps, "database" | "policy">,
	type: string,
	slug: string,
) {
	const row = await deps.database.query.protocol.findFirst({
		where: { slug },
		with: { type: { columns: { name: true, shortName: true } } },
	});
	if (row === undefined || row.status !== "published") return undefined;
	if (row.type.shortName.toLowerCase() !== type.toLowerCase()) return undefined;
	const ref = {
		kind: "protocol" as const,
		id: row.id,
		typeId: row.typeId,
		published: true,
	};
	if (!deps.policy.can(ANONYMOUS, "core:protocol.read", ref)) return undefined;
	return row;
}

/** The public page of a protocol, or `undefined` when there is none (see `findPublicProtocol`). */
export async function loadPublicProtocol(
	deps: PublicProtocolDeps,
	type: string,
	slug: string,
): Promise<PublicProtocol | undefined> {
	const row = await findPublicProtocol(deps, type, slug);
	if (row === undefined) return undefined;
	// Reading was allowed above, so the text exists.
	const text = (await readProtocolText(deps.access, row.id, ANONYMOUS, {
		version: "public",
	}))!;
	return {
		slug: row.slug,
		type: row.type.shortName.toLowerCase(),
		typeName: row.type.name,
		date: dateTextOf(row),
		outline: deps.outline(text),
	};
}
