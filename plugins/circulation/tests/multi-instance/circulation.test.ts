import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	defaultOptions,
	type RunningMockOidc,
	startMockOidc,
} from "@tingbok/mock-oidc";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { afterAll, expect, it } from "vitest";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import {
	announceMeetingType,
	type Instance,
	startInstances,
	until,
} from "../../../../tests/multi-instance/harness.ts";
import { pluginActions } from "../../../../tests/multi-instance/plugin-action.ts";
import {
	mockUser,
	PUBLIC_URL,
	signIn,
} from "../../../../tests/multi-instance/session.ts";
import type { ResolutionView } from "../../actions.ts";

/*
 * People start a resolution, vote on it and end it on two instances at the same moment. It still starts once, every
 * vote counts once, and it ends once: with one motion and one record in the next protocol.
 */
const PLUGINS =
	"builtin:people,builtin:attendance,builtin:motions,tingbok:ballots,tingbok:circulation";
const database = await useTestDatabase();
const mock: RunningMockOidc = await startMockOidc(
	{
		...defaultOptions({}),
		keyFile: join(mkdtempSync(join(tmpdir(), "mock-oidc-")), "key.pem"),
	},
	{ port: 0, host: "127.0.0.1" },
);
afterAll(() => mock.close());
mock.mock.options.issuer = mock.url;
const [a, b] = (await startInstances(2, database, {
	PUBLIC_URL,
	OIDC_ISSUER: mock.url,
	OIDC_CLIENT_ID: "tingbok-dev",
	OIDC_CLIENT_SECRET: "tingbok-dev-secret",
	OIDC_ADMIN_GROUP: "admin",
	ADDRESS_HEADER: "X-Forwarded-For",
})) as [Instance, Instance];

/** Gives a second delivery the time to show up. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 1500));
const NAMES = ["Vera Voter", "Viktor Voter", "Volker Voter"];

it("starts, counts and ends a resolution once, whichever instance does the work", async () => {
	const enabled = await fetch(
		`${a.url}/test/plugin-pages?active=${encodeURIComponent(PLUGINS)}`,
	);
	expect(enabled.status, await enabled.text()).toBe(200);
	await until(async () => {
		const response = await fetch(`${b.url}/test/plugin-pages`);
		const { active } = (await response.json()) as { active: string[] };
		return active.includes("tingbok:circulation");
	});
	// Everybody may edit here, so the first voter also runs the resolution.
	const voters = await Promise.all(
		NAMES.map(async (name, index) => {
			const id = `voter-${index}`;
			const address = `198.51.100.${70 + index}`;
			mockUser(mock, id, {
				name,
				email: `${id}@example.org`,
				groups: ["admin"],
			});
			const cookies = await signIn(mock, id, a, b, address);
			return (plugin: string) => pluginActions(plugin, { cookies, address });
		}),
	);
	const chair = voters[0]!;
	const act = chair("tingbok:circulation");
	const people = () =>
		database.sql<{ id: string }[]>`
			SELECT id FROM plugin_builtin_people.person WHERE user_id IS NOT NULL`;
	await until(async () => (await people()).length === NAMES.length);

	// raw-sql: a meeting type with a protocol that is planned.
	const [type] = await database.sql`
		INSERT INTO meeting_type (name, short_name) VALUES ('Board', 'bz') RETURNING id`;
	const typeId = type!.id as string;
	await announceMeetingType([a, b], typeId);
	const date = Temporal.Now.plainDateISO().add({ days: 20 }).toString();
	const [protocol] = await database.sql`
		INSERT INTO protocol (slug, type_id) VALUES (${`bz-${date}`}, ${typeId}) RETURNING id`;

	const group = await chair("builtin:people")<{ value: { groupId: string } }>(
		a,
		"createGroup",
		{ handle: "board", displayName: "Board" },
	);
	const { groupId } = group.value;
	await chair("builtin:people")(b, "setGroupMembers", {
		groupId,
		members: (await people()).map(({ id }) => ({ personId: id })),
	});
	await chair("builtin:motions")(a, "saveCategories", {
		categories: [
			{
				key: "simple",
				label: "Simple majority",
				rule: {
					conditions: [
						{
							kind: "share",
							basis: "cast",
							threshold: { num: 1, den: 2, strict: true },
							abstentions: "ignore",
						},
					],
				},
				autoApply: false,
			},
		],
	});
	await expect(
		act(b, "saveKind", {
			typeId,
			name: "Decision of the board",
			groupId,
			category: "simple",
			participation: 0,
			unanimous: false,
			mode: "named",
			changeable: false,
			links: false,
			names: false,
			days: 7,
			remindDays: 2,
			recordTypeId: typeId,
			heading: "Resolutions by circulation",
		}),
	).resolves.toEqual({});
	const { kinds } = await act<{ kinds: { id: string; deadline: string }[] }>(
		a,
		"draft",
		{ typeId },
	);
	const { id } = await act<{ id: string }>(b, "saveDraft", {
		typeId,
		kindId: kinds[0]!.id,
		title: "New laptop",
		body: "We buy a laptop.",
		deadline: kinds[0]!.deadline,
	});

	const starts = await Promise.all(
		[a, b, a, b].map((instance) =>
			act<{ problem?: string }>(instance, "start", { typeId, id }),
		),
	);
	expect(starts.filter(({ problem }) => problem === undefined)).toHaveLength(1);
	expect(starts.filter(({ problem }) => problem === "gone")).toHaveLength(3);
	const see = async (instance: Instance) =>
		(await act<{ resolution: ResolutionView }>(instance, "resolution", { id }))
			.resolution;
	// Both instances may find that the vote is not open yet, and open it.
	const seen = await Promise.all([a, b, a, b].map(see));
	expect(seen.every(({ ballot }) => ballot !== undefined)).toBe(true);
	const ballots = await database.sql`
		SELECT count(*)::int AS count FROM plugin_tingbok_ballots.ballot`;
	expect(ballots).toEqual([{ count: 1 }]);

	// Everybody sends two different votes at once, one to each instance, and the page asks for the end after each.
	const outcomes = await Promise.all(
		voters.flatMap((voter) =>
			([a, b] as const).map(async (instance, index) => {
				const own = voter("tingbok:circulation");
				const { outcome } = await own<{ outcome: string }>(instance, "vote", {
					id,
					option: index === 0 ? "for" : "against",
				});
				await own(instance, "settle", { id });
				return outcome;
			}),
		),
	);
	expect(outcomes.filter((outcome) => outcome === "counted")).toHaveLength(
		NAMES.length,
	);
	await until(async () => (await see(a)).result?.motionId !== undefined);
	await until(async () => {
		const [row] = await database.sql`
			SELECT inserted_in FROM plugin_tingbok_circulation.resolution`;
		return row!.inserted_in === protocol!.id;
	});
	await settle();

	const { state, result } = await see(b);
	expect(["accepted", "declined"]).toContain(state);
	expect(result!.counts!.for + result!.counts!.against).toBe(NAMES.length);
	const motions = await database.sql`
		SELECT count(*)::int AS count FROM plugin_builtin_motions.motion`;
	expect(motions).toEqual([{ count: 1 }]);
	const source = await fetch(
		`${b.url}/test/collab?${new URLSearchParams({ protocol: protocol!.id as string, key: "source", op: "read" })}`,
	);
	const { text } = (await source.json()) as { text: string };
	expect(text.match(/^## Resolutions by circulation$/gm)).toHaveLength(1);
	expect(text.match(/^resolution: /gm)).toHaveLength(1);
	expect(text).toContain(`resolution: ${id}`);

	// It is over, so ending it once more changes nothing.
	const ends = await Promise.all(
		[a, b].map((instance) =>
			act<{ done: boolean }>(instance, "withdraw", { typeId, id }),
		),
	);
	expect(ends).toEqual([{ done: false }, { done: false }]);
});
