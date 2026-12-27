/*
 * The public page of a published protocol (`/p/<type short name>/<slug>`). It always shows the
 * public version to an anonymous reader, whoever is signed in, so the page is the same for everyone
 * and can be cached. A protocol is public only when it is published and its type allows anonymous
 * reading; everything else, and a type name that does not match, is "not found".
 */
import { parse as parseYaml } from "yaml";
import type { OutlineItem } from "#lib/protocols/outline.ts";
import type { Database } from "../db/client.ts";
import type { Policy } from "../permissions/policy.ts";
import type { Actor } from "../permissions/types.ts";
import {
	readProtocolText,
	type ProtocolAccessDeps,
} from "../protocol-access/index.ts";
import type { Temporal } from "#lib/time/temporal.ts";
import { dateTextOf } from "./list.ts";

const ANONYMOUS: Actor = { kind: "anonymous" };

export type PublicProtocolDeps = {
	database: Database;
	access: ProtocolAccessDeps;
	policy: Policy;
	/** Turns the public text into the outline the page shows. */
	outline: (text: string, protocolId: string) => Promise<OutlineItem[]>;
};

/** What the public page shows. Nothing about internal parts, versions, people or editing. */
export type PublicProtocol = {
	slug: string;
	/** The canonical (lower case) type segment of the URL. */
	type: string;
	typeName: string;
	date: string;
	/** The front-matter `title`, when the text has one. */
	frontTitle?: string;
	outline: OutlineItem[];
};

/** What the page's head needs besides the page: public-safe facts only (§10.9). */
export type PublicProtocolMeta = {
	id: string;
	typeId: string;
	protocolIndexing: "inherit" | "index" | "noindex";
	typeIndexing: "inherit" | "index" | "noindex";
	/** The front-matter `location`, only when the type declares `location` as a text field. */
	location?: string;
	startsAtLocal: Temporal.PlainDateTime | null;
	endsAtLocal: Temporal.PlainDateTime | null;
	dateOnly: boolean;
	/** The last publish: a published protocol always has one. */
	publishedAt: Temporal.Instant;
	/** The public agenda titles, in order. */
	agendaTitles: string[];
};

/** The leading YAML block of a text as an object (empty when absent or malformed). */
export function frontMatterOf(text: string): Record<string, unknown> {
	const block = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
	if (block === null) return {};
	try {
		const data = parseYaml(block[1]!) as unknown;
		return typeof data === "object" && data !== null && !Array.isArray(data)
			? (data as Record<string, unknown>)
			: {};
	} catch {
		return {};
	}
}

const stringOf = (value: unknown): string | undefined =>
	typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;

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
		with: {
			type: {
				columns: { name: true, shortName: true, indexing: true, fields: true },
			},
		},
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

/**
 * The public page of a protocol, or `undefined` when there is none (see `findPublicProtocol`). `meta`
 * is for the page's head and never reaches the browser.
 */
export async function loadPublicProtocol(
	deps: PublicProtocolDeps,
	type: string,
	slug: string,
): Promise<(PublicProtocol & { meta: PublicProtocolMeta }) | undefined> {
	const row = await findPublicProtocol(deps, type, slug);
	if (row === undefined) return undefined;
	// Reading was allowed above, so the text exists.
	const text = (await readProtocolText(deps.access, row.id, ANONYMOUS, {
		version: "public",
	}))!;
	const front = frontMatterOf(text);
	const agenda = await deps.database.query.agendaItem.findMany({
		columns: { title: true },
		where: { protocolId: row.id },
		orderBy: { position: "asc" },
	});
	const declaresLocation = row.type.fields.some(
		(field) => field.key === "location" && field.kind === "text",
	);
	return {
		slug: row.slug,
		type: row.type.shortName.toLowerCase(),
		typeName: row.type.name,
		date: dateTextOf(row),
		frontTitle: stringOf(front.title),
		outline: await deps.outline(text, row.id),
		meta: {
			id: row.id,
			typeId: row.typeId,
			protocolIndexing: row.indexing,
			typeIndexing: row.type.indexing,
			location: declaresLocation ? stringOf(front.location) : undefined,
			startsAtLocal: row.startsAtLocal,
			endsAtLocal: row.endsAtLocal,
			dateOnly: row.dateOnly,
			publishedAt: row.publishedAt!,
			agendaTitles: agenda.map((item) => item.title),
		},
	};
}
