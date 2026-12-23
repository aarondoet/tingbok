/*
 * The badges under a protocol's title (ADR 0070): the plugins answer the `protocol.badges` collect point, and
 * core checks each answer and resolves the protocol it refers to. A link is added only when the reader may read
 * that protocol on the page that shows the badge: in the app with `core:protocol.read`; on the public page only a
 * published protocol the anonymous actor may read, at its public address. The link's text is the protocol's
 * public label (the type's name and the date), never a title from the text.
 */
import type { ProtocolBadge } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import { m } from "#lib/i18n/generated/messages.js";
import { publicPath } from "#lib/protocols/public-path.ts";
import type { Database } from "../db/client.ts";
import type { Policy } from "../permissions/policy.ts";
import type { Actor } from "../permissions/types.ts";
import { dateTextOf } from "./list.ts";

/** A badge as the page renders it. */
export type BadgeView = {
	label: string;
	tone: ProtocolBadge["tone"];
	link?: { href: string; text: string };
};

/** The engine's `run`, for the badges point. */
export type RunBadgesHook = (
	point: "protocol.badges",
	payload: {
		protocolId: string;
		typeId: string;
		actor: { kind: Actor["kind"]; id?: string };
	},
) => Promise<unknown>;

export type BadgeDeps = {
	database: Database;
	policy: Policy;
	run: RunBadgesHook;
};

/** What a plugin may answer; anything else is dropped. */
const answer = v.object({
	label: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(200)),
	tone: v.picklist(["neutral", "success", "warning"]),
	protocolId: v.optional(v.pipe(v.string(), v.uuid())),
});

/** The badges of a protocol for `actor` on the app's protocol page (`app`) or on the public page (`public`). */
export async function protocolBadges(
	deps: BadgeDeps,
	input: {
		protocolId: string;
		typeId: string;
		actor: Actor;
		page: "app" | "public";
	},
): Promise<BadgeView[]> {
	const { actor } = input;
	const answers = (await deps.run("protocol.badges", {
		protocolId: input.protocolId,
		typeId: input.typeId,
		actor: "id" in actor ? { kind: actor.kind, id: actor.id } : actor,
	})) as unknown[];
	const badges: BadgeView[] = [];
	for (const entry of answers.flatMap((list) =>
		Array.isArray(list) ? (list as unknown[]) : [],
	)) {
		const parsed = v.safeParse(answer, entry);
		if (!parsed.success) continue;
		const { label, tone, protocolId } = parsed.output;
		const link =
			protocolId === undefined
				? undefined
				: await linkTo(deps, protocolId, actor, input.page);
		badges.push({ label, tone, ...(link === undefined ? {} : { link }) });
	}
	return badges;
}

/** The link to a protocol for `actor`, or `undefined` when the reader may not read it on that page. */
async function linkTo(
	deps: BadgeDeps,
	protocolId: string,
	actor: Actor,
	page: "app" | "public",
): Promise<BadgeView["link"]> {
	const row = await deps.database.query.protocol.findFirst({
		where: { id: protocolId },
		with: { type: { columns: { name: true, shortName: true } } },
	});
	if (row === undefined) return undefined;
	const published = row.status === "published";
	const ref = {
		kind: "protocol" as const,
		id: row.id,
		typeId: row.typeId,
		published: published || row.status === "publishing",
	};
	if (page === "public" && !published) return undefined;
	if (!deps.policy.can(actor, "core:protocol.read", ref)) return undefined;
	return {
		href:
			page === "public"
				? publicPath(row.type.shortName, row.slug)
				: `/protocols/${row.slug}`,
		text: m.protocol_view_title({
			type: row.type.name,
			date: dateTextOf(row),
		}),
	};
}
