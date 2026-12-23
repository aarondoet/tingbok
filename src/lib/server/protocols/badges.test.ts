import { describe, expect, it } from "vitest";
import { Temporal } from "#lib/time/temporal.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { anonymous, user } from "../../../../tests/helpers/permissions.ts";
import type { Database } from "../db/client.ts";
import type { Policy } from "../permissions/policy.ts";
import type { Actor, PermissionId } from "../permissions/types.ts";
import { type BadgeDeps, protocolBadges } from "./badges.ts";

useLocale("en");

const TYPE = "00000000-0000-4000-8000-0000000000aa";
const SELF = "00000000-0000-4000-8000-000000000001";
const PUBLISHED = "00000000-0000-4000-8000-000000000002";
const DRAFT = "00000000-0000-4000-8000-000000000003";
const SECRET = "00000000-0000-4000-8000-000000000004";
const MISSING = "00000000-0000-4000-8000-000000000005";
const PUBLISHING = "00000000-0000-4000-8000-000000000006";

type Row = {
	id: string;
	slug: string;
	typeId: string;
	status: string;
	startsAtLocal: Temporal.PlainDateTime | null;
	dateOnly: boolean;
	type: { name: string; shortName: string };
};

const row = (id: string, slug: string, status: string, typeId = TYPE): Row => ({
	id,
	slug,
	typeId,
	status,
	startsAtLocal: Temporal.PlainDateTime.from("2027-01-05T19:00"),
	dateOnly: true,
	type: { name: "Board", shortName: "BOARD" },
});

const rows = new Map<string, Row>([
	[PUBLISHED, row(PUBLISHED, "board-2027-01-05", "published")],
	[PUBLISHING, row(PUBLISHING, "board-2027-01-06", "publishing")],
	[DRAFT, row(DRAFT, "board-2027-01-07", "draft")],
	[SECRET, row(SECRET, "secret-2027-01-08", "published", "secret-type")],
]);

const database = {
	query: {
		protocol: {
			findFirst: async ({ where }: { where: { id: string } }) =>
				rows.get(where.id),
		},
	},
} as unknown as Database;

/** Signed-in readers read every type but `secret-type`; the anonymous actor reads published protocols only. */
const policy = {
	can: (
		actor: Actor,
		_permission: PermissionId,
		ref: { typeId: string; published: boolean },
	) => ref.typeId !== "secret-type" && (actor.kind === "user" || ref.published),
} as unknown as Policy;

const depsFor = (answers: unknown[], seen: unknown[] = []): BadgeDeps => ({
	database,
	policy,
	run: async (_point, payload) => {
		seen.push(payload);
		return answers;
	},
});

const input = (actor: Actor, page: "app" | "public") => ({
	protocolId: SELF,
	typeId: TYPE,
	actor,
	page,
});

describe("protocolBadges", () => {
	it("passes the reader without its groups and joins the plugins' lists", async () => {
		const seen: unknown[] = [];
		const badges = await protocolBadges(
			depsFor(
				[
					[{ label: "Approved", tone: "success" }],
					undefined,
					[{ label: "Archived", tone: "neutral" }],
				],
				seen,
			),
			input(user("board"), "app"),
		);
		expect(badges).toEqual([
			{ label: "Approved", tone: "success" },
			{ label: "Archived", tone: "neutral" },
		]);
		expect(seen).toEqual([
			{
				protocolId: SELF,
				typeId: TYPE,
				actor: { kind: "user", id: "user-1" },
			},
		]);
	});

	it("passes the anonymous actor as it is", async () => {
		const seen: unknown[] = [];
		await protocolBadges(depsFor([], seen), input(anonymous, "public"));
		expect(seen).toEqual([
			{ protocolId: SELF, typeId: TYPE, actor: { kind: "anonymous" } },
		]);
	});

	it("drops answers that are not badges", async () => {
		const badges = await protocolBadges(
			depsFor([
				[
					{ label: "", tone: "success" },
					{ label: "Loud", tone: "danger" },
					{ label: "Link", tone: "neutral", protocolId: "not-a-uuid" },
					"text",
					{ label: "  Kept  ", tone: "warning" },
				],
			]),
			input(user(), "app"),
		);
		expect(badges).toEqual([{ label: "Kept", tone: "warning" }]);
	});

	it("links a protocol the reader may read in the app", async () => {
		const badges = await protocolBadges(
			depsFor([
				[
					{ label: "A", tone: "success", protocolId: PUBLISHED },
					{ label: "B", tone: "success", protocolId: DRAFT },
					{ label: "C", tone: "success", protocolId: SECRET },
					{ label: "D", tone: "success", protocolId: MISSING },
				],
			]),
			input(user(), "app"),
		);
		expect(badges).toEqual([
			{
				label: "A",
				tone: "success",
				link: {
					href: "/protocols/board-2027-01-05",
					text: "Board, 2027-01-05",
				},
			},
			{
				label: "B",
				tone: "success",
				link: {
					href: "/protocols/board-2027-01-07",
					text: "Board, 2027-01-05",
				},
			},
			{ label: "C", tone: "success" },
			{ label: "D", tone: "success" },
		]);
	});

	it("links only published protocols the anonymous actor may read on the public page", async () => {
		const badges = await protocolBadges(
			depsFor([
				[
					{ label: "A", tone: "success", protocolId: PUBLISHED },
					{ label: "B", tone: "success", protocolId: DRAFT },
					{ label: "C", tone: "success", protocolId: SECRET },
					{ label: "E", tone: "success", protocolId: PUBLISHING },
				],
			]),
			input(anonymous, "public"),
		);
		expect(badges).toEqual([
			{
				label: "A",
				tone: "success",
				link: { href: "/p/board/board-2027-01-05", text: "Board, 2027-01-05" },
			},
			{ label: "B", tone: "success" },
			{ label: "C", tone: "success" },
			{ label: "E", tone: "success" },
		]);
	});
});
