/*
 * What the motions plugin offers the search index (SPEC §9.2): the kind of motions and their entries. Motions
 * are always public (§4.14), so each motion has one public entry, audienced by the types of the protocols in
 * which it occurs or is referenced outside internal scopes. A motion that was decided outside of a protocol has
 * an internal entry instead until the protocol that records it is published.
 */
import type { PluginDb } from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { eq, inArray } from "drizzle-orm";
import { m } from "./i18n.gen.js";
import {
	motion,
	motionAppearance,
	motionOccurrence,
	motionOutside,
	motionProtocol,
} from "./schema.ts";

export const MOTION_KIND = "builtin:motions/motion";
export const motionSource = (motionId: string) => `${MOTION_KIND}:${motionId}`;

/** The longest first line that a title carries after the identity, in characters. */
const TITLE_LINE = 120;

/** The kind, with its facets: the outcome, the effective category, the proposers, the tags and the draft flag. */
export const motionKind = {
	id: MOTION_KIND,
	label: m.search_kind_motion,
	icon: "gavel",
	facets: [
		{
			key: "status",
			label: m.search_facet_status,
			type: "enum" as const,
			options: [
				{ value: "accepted", label: m.status_accepted },
				{ value: "declined", label: m.status_declined },
				{ value: "undecided", label: m.status_undecided },
			],
		},
		{
			key: "category",
			label: m.search_facet_category,
			type: "tags" as const,
		},
		{
			key: "proposers",
			label: m.search_facet_proposers,
			type: "handle" as const,
		},
		{ key: "tags", label: m.search_facet_tags, type: "tags" as const },
		{ key: "draft", label: m.draft, type: "boolean" as const },
	],
};

/** A motion's current state, as the table holds it. */
export interface MotionRow {
	id: string;
	typeId: string;
	createdOn: string;
	draft: boolean;
	status: string | null;
	effectiveCategory: string | null;
	proposers: string[];
	tags: string[];
	body: string;
}

/** Where a motion appears: the access of the place and the type of its protocol. */
export interface PlaceRow {
	access: string;
	typeId: string;
}

/** A decision outside of a protocol, with the type of the published protocol that records it. */
export interface OutsideRow {
	publishedTypeId?: string;
}

/**
 * The current state of the given motions, their places, the start of their latest occurrence and the decisions
 * outside of a protocol.
 */
export async function loadMotionRows(db: PluginDb, ids: readonly string[]) {
	const motions = new Map<string, MotionRow>();
	const places = new Map<string, PlaceRow[]>(ids.map((id) => [id, []]));
	const latest = new Map<string, string>();
	const outside = new Map<string, OutsideRow>();
	if (ids.length === 0) return { motions, places, latest, outside };
	const list = [...ids];
	const rows = await db.select().from(motion).where(inArray(motion.id, list));
	for (const row of rows) motions.set(row.id, row);
	const appearances = await db
		.select({
			motionId: motionAppearance.motionId,
			access: motionAppearance.access,
			typeId: motionProtocol.typeId,
		})
		.from(motionAppearance)
		.innerJoin(
			motionProtocol,
			eq(motionProtocol.protocolId, motionAppearance.protocolId),
		)
		.where(inArray(motionAppearance.motionId, list));
	for (const place of appearances) {
		const found = places.get(place.motionId)!;
		found.push({ access: place.access, typeId: place.typeId });
		places.set(place.motionId, found);
	}
	const occurrences = await db
		.select({
			motionId: motionOccurrence.motionId,
			startsAt: motionProtocol.startsAt,
		})
		.from(motionOccurrence)
		.innerJoin(
			motionProtocol,
			eq(motionProtocol.protocolId, motionOccurrence.protocolId),
		)
		.where(inArray(motionOccurrence.motionId, list));
	const decisions = await db
		.select({
			motionId: motionOutside.motionId,
			startsAt: motionOutside.decidedAt,
			typeId: motionProtocol.typeId,
			draft: motionProtocol.draft,
		})
		.from(motionOutside)
		.leftJoin(
			motionProtocol,
			eq(motionProtocol.protocolId, motionOutside.recordedIn),
		)
		.where(inArray(motionOutside.motionId, list));
	for (const { motionId, typeId, draft } of decisions) {
		outside.set(
			motionId,
			typeId !== null && draft === false ? { publishedTypeId: typeId } : {},
		);
	}
	for (const { motionId, startsAt } of [...occurrences, ...decisions]) {
		const known = latest.get(motionId);
		if (known === undefined || startsAt > known) latest.set(motionId, startsAt);
	}
	return { motions, places, latest, outside };
}

/** The first line of a plain text, cut to the title's length. */
export function firstLine(text: string): string {
	const end = text.indexOf("\n");
	return (end === -1 ? text : text.slice(0, end)).trim().slice(0, TITLE_LINE);
}

/**
 * The entry of one motion, or nothing when no place shows it publicly. The date is the start of the latest
 * occurrence (the creation date when the motion has none).
 */
export function motionEntry(
	row: MotionRow,
	places: readonly PlaceRow[],
	latest: string | undefined,
	plainText: (markdown: string) => string,
	outside?: OutsideRow,
) {
	const recorded = outside?.publishedTypeId;
	const access: "public" | "internal" =
		outside !== undefined && recorded === undefined ? "internal" : "public";
	const shown = places
		.filter((place) => place.access === "public")
		.map((place) => place.typeId);
	if (recorded !== undefined) shown.push(recorded);
	const typeIds = access === "public" ? [...new Set(shown)] : [row.typeId];
	if (typeIds.length === 0) return undefined;
	const body = plainText(row.body);
	return {
		sourceKey: motionSource(row.id),
		kind: MOTION_KIND,
		access,
		audience: { typeIds },
		languageTypeId: row.typeId,
		title: [row.id, firstLine(body)].filter((part) => part !== "").join(" "),
		body,
		url: `/x/builtin/motions/${row.id}`,
		linkPermission: "builtin:motions.read",
		date: Temporal.PlainDate.from((latest ?? row.createdOn).slice(0, 10)),
		facets: {
			status: row.status ?? "undecided",
			category: row.effectiveCategory ? [row.effectiveCategory] : [],
			proposers: row.proposers,
			tags: row.tags,
			draft: row.draft,
		},
		badges: row.draft ? [{ label: m.draft, icon: "square-pen" }] : [],
	};
}
