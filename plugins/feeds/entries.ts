/*
 * What the feeds list: the published protocols that anyone may read and that search engines may index, by their
 * last publish. An entry holds only what the public page shows: the title, the date and the public titles of the
 * agenda items. Never text of the protocol, the title of an internal item, or an attachment.
 */
import type { ServerContext } from "@tingbok/plugin-sdk";
import type { Temporal } from "@tingbok/plugin-sdk/time";
import { parse } from "yaml";

/** What loading needs of the plugin's context, which acts for a visitor: every reader gets the same feed. */
export type FeedSources = Pick<
	ServerContext,
	"access" | "protocols" | "seo" | "types"
> & { config: Pick<ServerContext["config"], "baseUrl"> };

/** A meeting type whose published protocols anyone may read. */
export type PublicType = { id: string; name: string; shortName: string };

export type FeedEntry = {
	id: string;
	typeId: string;
	/** The absolute address of the public page. */
	url: string;
	/** The protocol's own title, when it has one. */
	title?: string;
	typeName: string;
	/** The day of the meeting, with its time when the protocol has one. */
	date: Temporal.PlainDate | Temporal.PlainDateTime;
	/** The last publish. */
	publishedAt: Temporal.Instant;
	/** The titles of the agenda items; an internal item gives its public title. */
	agenda: string[];
};

/** How many protocols are read from the database at once. */
const PAGE_SIZE = 50;

/**
 * How many protocols are looked at for one feed. Only a site that hides most of its protocols from search engines
 * reaches it; the feed is then shorter than its setting, instead of slow.
 */
export const SCAN_LIMIT = 1000;

export async function publicTypes({
	types,
	protocols,
}: Pick<FeedSources, "types" | "protocols">): Promise<PublicType[]> {
	const found: PublicType[] = [];
	for (const { id } of await types.readable({ level: "public" })) {
		const type = await protocols.getType(id);
		if (type?.anonymousRead) {
			found.push({ id, name: type.name, shortName: type.shortName });
		}
	}
	return found;
}

/** The `title` of the front matter, as the public page takes it: text that is not blank. */
export function titleOf(text: string): string | undefined {
	const block = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
	if (block === null) return undefined;
	let data: unknown;
	try {
		data = parse(block[1]!);
	} catch {
		return undefined;
	}
	const title = (data as { title?: unknown } | null)?.title;
	return typeof title === "string" && title.trim() !== ""
		? title.trim()
		: undefined;
}

/**
 * The entries of the feed over `types`: the whole site's, or one meeting type's. At most `limit`, newest first. An
 * entry for which `show` gives nothing is left out, and the next protocol takes its place.
 */
export async function loadEntries<T>(
	{ access, config, protocols, seo }: FeedSources,
	{
		types,
		typeId,
		limit,
		show,
	}: {
		types: readonly PublicType[];
		typeId?: string;
		limit: number;
		show: (entry: FeedEntry) => Promise<T | undefined>;
	},
): Promise<T[]> {
	const known = new Map(types.map((type) => [type.id, type]));
	const entries: T[] = [];
	let after: string | undefined;
	for (let scanned = 0; scanned < SCAN_LIMIT; scanned += PAGE_SIZE) {
		const page = await protocols.find({
			publicOnly: true,
			order: "published",
			typeId,
			after,
			limit: PAGE_SIZE,
		});
		for (const { id: protocolId, slug, date, ...found } of page.protocols) {
			const type = known.get(found.typeId);
			if (type === undefined) continue;
			const { index } = await seo.indexing({
				kind: "protocol",
				protocolId,
				typeId: type.id,
			});
			if (!index) continue;
			const text = await protocols.readText(protocolId, { version: "public" });
			const agenda = await protocols.readAgenda(protocolId);
			// Asked last: a protocol that was unpublished or deleted while it was read is left out.
			const readable = await access.canRead(protocolId);
			if (!readable || text === undefined || agenda === undefined) continue;
			const shown = await show({
				id: protocolId,
				typeId: type.id,
				url: `${config.baseUrl}/p/${type.shortName.toLowerCase()}/${slug}`,
				title: titleOf(text),
				typeName: type.name,
				date,
				publishedAt: found.publishedAt!,
				agenda: agenda.map((item) => item.title),
			});
			if (shown === undefined) continue;
			entries.push(shown);
			if (entries.length === limit) return entries;
		}
		after = page.next;
		if (after === undefined) break;
	}
	return entries;
}
