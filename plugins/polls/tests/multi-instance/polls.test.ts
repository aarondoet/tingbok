import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	defaultOptions,
	type RunningMockOidc,
	startMockOidc,
} from "@tingbok/mock-oidc";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { afterAll, beforeAll, expect, it } from "vitest";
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
import type { PollView } from "../../actions.ts";

/*
 * People open, answer, end and decide a poll on two instances at the same moment. It still has one secret vote, ends
 * once and becomes one meeting, and the limit for its shared link counts what both instances see.
 */
const PLUGINS =
	"builtin:people,builtin:attendance,builtin:motions,tingbok:ballots,tingbok:polls";
const NAMES = ["Vera Voter", "Viktor Voter", "Volker Voter"];
/** As the plugin sets it for one shared link in an hour. */
const JOIN_LIMIT = 100;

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

type Act = ReturnType<typeof pluginActions>;
/** What each of the people does; the first one starts the polls. */
let voters: Act[];
let people: string[];
const POLL = {
	body: "",
	anonymous: false,
	multiple: false,
	open: true,
	addresses: [],
	link: false,
};
const see = async (act: Act, instance: Instance, id: string) =>
	(await act<{ poll: PollView }>(instance, "poll", { id })).poll;

beforeAll(async () => {
	const enabled = await fetch(
		`${a.url}/test/plugin-pages?active=${encodeURIComponent(PLUGINS)}`,
	);
	expect(enabled.status, await enabled.text()).toBe(200);
	await until(async () => {
		const response = await fetch(`${b.url}/test/plugin-pages`);
		const { active } = (await response.json()) as { active: string[] };
		return active.includes("tingbok:polls");
	});
	voters = await Promise.all(
		NAMES.map(async (name, index) => {
			const id = `voter-${index}`;
			const address = `198.51.100.${80 + index}`;
			mockUser(mock, id, {
				name,
				email: `${id}@example.org`,
				groups: ["admin"],
			});
			const cookies = await signIn(mock, id, a, b, address);
			return pluginActions("tingbok:polls", { cookies, address });
		}),
	);
	await until(async () => {
		const rows = await database.sql<{ id: string }[]>`
			SELECT id FROM plugin_builtin_people.person WHERE user_id IS NOT NULL`;
		people = rows.map(({ id }) => `person:${id}`);
		return people.length === NAMES.length;
	});
});

it("opens and ends an anonymous poll once", async () => {
	const act = voters[0]!;
	const { id } = await act<{ id: string }>(a, "create", {
		...POLL,
		kind: "question",
		title: "Drinks",
		options: [{ label: "Tea" }, { label: "Coffee" }],
		anonymous: true,
		people,
	});
	// Both instances may find that the vote is not open yet, and open it.
	const seen = await Promise.all(
		voters.flatMap((voter) => [see(voter, a, id), see(voter, b, id)]),
	);
	expect(seen.every(({ ballot }) => ballot !== undefined)).toBe(true);
	const ballots = () => database.sql`
		SELECT count(*)::int AS count, count(closed_at)::int AS closed
		FROM plugin_tingbok_ballots.ballot`;
	expect(await ballots()).toEqual([{ count: 1, closed: 0 }]);

	const ends = await Promise.all(
		[a, b, a, b].map((instance) =>
			act<{ done: boolean }>(instance, "end", { id }),
		),
	);
	expect(ends.filter(({ done }) => done)).toHaveLength(1);
	expect(await ballots()).toEqual([{ count: 1, closed: 1 }]);
	expect(await see(voters[1]!, b, id)).toMatchObject({
		state: "ended",
		counts: { o1: { yes: 0 }, o2: { yes: 0 } },
	});
});

it("takes every answer and plans one meeting", async () => {
	const act = voters[0]!;
	// raw-sql: a meeting type to plan the meeting in.
	const [type] = await database.sql`
		INSERT INTO meeting_type (name, short_name) VALUES ('Board', 'pz') RETURNING id`;
	const typeId = type!.id as string;
	await announceMeetingType([a, b], typeId);
	const day = Temporal.Now.plainDateISO().add({ days: 20 });
	const { id } = await act<{ id: string }>(b, "create", {
		...POLL,
		kind: "dates",
		title: "Next meeting",
		options: [
			{ start: `${day}T18:00` },
			{ start: `${day.add({ days: 1 })}T18:00` },
		],
		people,
		link: true,
	});
	const view = await see(act, a, id);
	const token = new URL(view.link!).searchParams.get("token")!;
	const [first, second] = view.options.map((option) => option.id);
	const answers = { [first!]: "yes", [second!]: "no" };
	const given = await Promise.all([
		...voters.map((voter, index) =>
			voter<{ problem?: string }>(index % 2 === 0 ? a : b, "answer", {
				id,
				answers,
			}),
		),
		...[a, b, a, b].map((instance, index) =>
			voters[1]!<{ problem?: string }>(instance, "join", {
				token,
				name: `Guest ${index}`,
				answers,
			}),
		),
	]);
	expect(given.every(({ problem }) => problem === undefined)).toBe(true);
	expect((await see(act, b, id)).counts![first!]).toEqual({ yes: 7, maybe: 0 });

	const choices = await Promise.all(
		[a, b, a, b].map((instance) =>
			act<{ problem?: string }>(instance, "decide", {
				id,
				option: first,
				as: "meeting",
				typeId,
			}),
		),
	);
	expect(choices.filter(({ problem }) => problem === undefined)).toHaveLength(
		1,
	);
	expect(choices.filter(({ problem }) => problem === "decided")).toHaveLength(
		3,
	);
	const protocols = await database.sql`
		SELECT slug FROM protocol WHERE type_id = ${typeId}`;
	expect(protocols).toEqual([{ slug: `pz-${day}` }]);
});

it("counts who comes through a shared link on every instance", async () => {
	const act = voters[0]!;
	const { id } = await act<{ id: string }>(a, "create", {
		...POLL,
		kind: "question",
		title: "Games",
		options: [{ label: "Chess" }, { label: "Cards" }],
		people: [],
		link: true,
	});
	const token = new URL((await see(act, b, id)).link!).searchParams.get(
		"token",
	);
	const problems: (string | undefined)[] = [];
	// An answer that is not complete counts as well.
	for (let round = 0; round < (JOIN_LIMIT + 10) / 10; round += 1) {
		const answers = await Promise.all(
			Array.from({ length: 10 }, (_, index) =>
				voters[index % 3]!<{ problem?: string }>(
					index % 2 === 0 ? a : b,
					"join",
					{ token, name: "Gus", answers: {} },
				),
			),
		);
		problems.push(...answers.map(({ problem }) => problem));
	}
	expect(problems.filter((problem) => problem === "incomplete")).toHaveLength(
		JOIN_LIMIT,
	);
	expect(problems.filter((problem) => problem === "too-many")).toHaveLength(10);
});
