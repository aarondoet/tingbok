import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	defaultOptions,
	type RunningMockOidc,
	startMockOidc,
} from "@tingbok/mock-oidc";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { parse, stringify } from "devalue";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import {
	announceMeetingType,
	type Instance,
	startInstances,
	until,
} from "../../../../tests/multi-instance/harness.ts";
import {
	type Jar,
	mockUser,
	PUBLIC_URL,
	signIn,
} from "../../../../tests/multi-instance/session.ts";
import type { BallotView, Overview } from "../../actions.ts";
import type { Option } from "../../model.ts";
import { CAST_PATH } from "../../paper-format.ts";
import {
	blankPapers,
	blindedOf,
	type Paper,
	signPapers,
} from "../../papers.ts";

/*
 * People vote in one ballot on two instances at the same moment. Whichever instance a request reaches, a ballot
 * opens once, every voter and every paper counts once, and the result is written into the protocol once.
 */
const PLUGINS =
	"builtin:people,builtin:attendance,builtin:motions,tingbok:ballots";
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

/** The address of the remote function `callPluginAction`, as the built client names it. */
function actionPath(): string {
	const folder = "build/client/_app/immutable/chunks";
	for (const name of readdirSync(folder)) {
		if (!name.endsWith(".js")) continue;
		const id = /[a-z0-9]+\/callPluginAction/.exec(
			readFileSync(join(folder, name), "utf8"),
		);
		if (id) return `/_app/remote/${id[0]}`;
	}
	throw new Error("The build has no callPluginAction");
}

/** Calls an action of the plugin on an instance, as its page does in a browser. */
async function act<T>(
	instance: Instance,
	cookies: Jar,
	name: string,
	input: object,
): Promise<T> {
	const response = await fetch(`${instance.url}${actionPath()}`, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			origin: PUBLIC_URL,
			cookie: cookies.header(),
			"x-forwarded-for": "198.51.100.60",
		},
		body: JSON.stringify({
			payload: Buffer.from(
				stringify({ plugin: "tingbok:ballots", name, input }),
			).toString("base64url"),
			refreshes: [],
		}),
	});
	const text = await response.text();
	expect(response.status, text).toBe(200);
	const answer = JSON.parse(text) as { type: string; data: string };
	expect(answer.type, text).toBe("result");
	return (parse(answer.data) as { _: T })._;
}

/** Sends the vote on a paper, as a browser does: without a session. */
async function cast(
	instance: Instance,
	ballot: string,
	paper: Paper,
	option: Option,
) {
	const { token, signature } = paper as Extract<Paper, { state: "ready" }>;
	const response = await fetch(`${instance.url}${CAST_PATH}`, {
		method: "POST",
		headers: { "content-type": "application/json", origin: PUBLIC_URL },
		body: JSON.stringify({ ballot, token, signature, option }),
	});
	const text = await response.text();
	expect(response.status, text).toBe(200);
	return (JSON.parse(text) as { outcome: string }).outcome;
}

const collab = (instance: Instance, params: Record<string, string>) =>
	fetch(
		`${instance.url}/test/collab?${new URLSearchParams({ protocol: protocolId, key: "source", ...params })}`,
	);
const source = async (instance: Instance) =>
	((await (await collab(instance, { op: "read" })).json()) as { text: string })
		.text;

const NAMES = ["Vera Voter", "Viktor Voter", "Volker Voter"];
let protocolId = "";
let voters: Jar[] = [];
/** The numbers of the two motions. */
let motions: string[] = [];

beforeAll(async () => {
	const enabled = await fetch(
		`${a.url}/test/plugin-pages?active=${encodeURIComponent(PLUGINS)}`,
	);
	expect(enabled.status, await enabled.text()).toBe(200);
	await until(async () => {
		const response = await fetch(`${b.url}/test/plugin-pages`);
		const { active } = (await response.json()) as { active: string[] };
		return active.includes("tingbok:ballots");
	});

	// Everybody may edit here, so the first voter also runs the votes.
	voters = await Promise.all(
		NAMES.map((name, index) => {
			const id = `voter-${index}`;
			mockUser(mock, id, {
				name,
				email: `${id}@example.org`,
				groups: ["admin"],
			});
			return signIn(mock, id, a, b, `198.51.100.${60 + index}`);
		}),
	);
	const people = () =>
		database.sql<{ id: string; display_name: string }[]>`
			SELECT id, display_name FROM plugin_builtin_people.person
			WHERE user_id IS NOT NULL ORDER BY display_name`;
	await until(async () => (await people()).length === NAMES.length);

	// raw-sql: a meeting type and its meeting of today.
	const [type] = await database.sql`
		INSERT INTO meeting_type (name, short_name) VALUES ('Board', 'bv') RETURNING id`;
	const typeId = type!.id as string;
	await announceMeetingType([a, b], typeId);
	const [protocol] = await database.sql`
		INSERT INTO protocol (slug, type_id, status, drafted_at)
		VALUES (${`bv-${Temporal.Now.plainDateISO().toString()}`}, ${typeId}, 'draft', now())
		RETURNING id`;
	protocolId = protocol!.id as string;
	const text = [
		"---",
		"attendees:",
		...(await people()).map(({ id }) => `  - person: ${id}`),
		"---",
		"",
		"## Votes",
		"",
		"```motion",
		"We buy a shed.",
		"```",
		"",
		"```motion",
		"We paint it green.",
		"```",
		"",
	].join("\n");
	expect((await collab(a, { op: "append", at: "end", text })).status).toBe(200);
	const compiled = await fetch(
		`${a.url}/test/meetings?${new URLSearchParams({ op: "compile", protocol: protocolId })}`,
	);
	expect(compiled.status).toBe(200);
	await until(async () => (await source(b)).match(/id: M-/g)?.length === 2);
	motions = [...(await source(b)).matchAll(/id: (M-\d+)/g)].map(
		(match) => match[1]!,
	);
});

const overview = (cookies: Jar) =>
	act<Overview>(b, cookies, "overview", { protocol: protocolId });

/** Opens a ballot on both instances at once; one of them does it. */
async function open(motion: string, mode: string): Promise<BallotView> {
	const input = { protocol: protocolId, motion, mode };
	const answers = await Promise.all(
		[a, b, a, b].map((instance) =>
			act<{ problem?: string }>(instance, voters[0]!, "open", input),
		),
	);
	expect(answers.filter(({ problem }) => problem === undefined)).toHaveLength(
		1,
	);
	expect(
		answers.filter(({ problem }) => problem === "already-open"),
	).toHaveLength(3);
	const { ballots } = await overview(voters[0]!);
	const open = ballots.filter(
		(ballot) => ballot.motionId === motion && ballot.state === "open",
	);
	expect(open).toHaveLength(1);
	expect(open[0]!.heads).toBe(NAMES.length);
	return open[0]!;
}

/** Closes a ballot on both instances at once, and writes its result from both, as two open pages do. */
async function close(ballot: BallotView): Promise<BallotView> {
	const input = { protocol: protocolId, ballot: ballot.id };
	const outcomes = await Promise.all(
		[a, b].map((instance) =>
			act<{ outcome: string }>(instance, voters[0]!, "close", input),
		),
	);
	expect(outcomes.map(({ outcome }) => outcome).sort()).toEqual([
		"closed",
		"gone",
	]);
	const written = await Promise.all(
		[a, b].map((instance) =>
			act<{ written: boolean }>(instance, voters[0]!, "write", input),
		),
	);
	expect(written).toEqual([{ written: true }, { written: true }]);
	const { ballots } = await overview(voters[0]!);
	return ballots.find(({ id }) => id === ballot.id)!;
}

describe("a ballot on two instances", () => {
	it("counts everybody once in a vote by name, and writes the names once", async () => {
		const ballot = await open(motions[0]!, "named");
		// Everybody sends two different votes at once, one to each instance.
		const outcomes = await Promise.all(
			voters.flatMap((cookies) =>
				([a, b] as const).map((instance, index) =>
					act<{ outcome: string }>(instance, cookies, "vote", {
						protocol: protocolId,
						ballot: ballot.id,
						option: index === 0 ? "for" : "against",
					}),
				),
			),
		);
		const counted = outcomes.filter(({ outcome }) => outcome === "counted");
		expect(counted).toHaveLength(NAMES.length);
		expect(
			outcomes.filter(({ outcome }) => outcome === "already"),
		).toHaveLength(NAMES.length);

		const { result, voted } = await close(ballot);
		expect(voted).toBe(NAMES.length);
		expect(result!.counts.for + result!.counts.against).toBe(NAMES.length);
		const text = await source(a);
		expect(text.match(/^votes:/gm)).toHaveLength(1);
		expect(text).toMatch(/^time: "?\d\d:\d\d"?$/m);
	});

	it("counts every paper once in a secret vote, and none that comes too late", async () => {
		const ballot = await open(motions[1]!, "secret");
		const { publicKey } = ballot.mine!;
		const papers = await Promise.all(
			voters.map(async (cookies) => {
				// Two devices of one person ask at the same moment: one of them gets the paper.
				const devices = await Promise.all(
					([a, b] as const).map(async (instance) => {
						const blank = await blankPapers(publicKey!, 1);
						const answer = await act<{
							outcome: string;
							signatures?: string[];
						}>(instance, cookies, "papers", {
							protocol: protocolId,
							ballot: ballot.id,
							blinded: blindedOf(blank),
						});
						return { blank, ...answer };
					}),
				);
				expect(devices.map(({ outcome }) => outcome).sort()).toEqual([
					"already",
					"issued",
				]);
				const { blank, signatures } = devices.find(
					({ outcome }) => outcome === "issued",
				)!;
				return (await signPapers(publicKey!, blank, signatures!))[0]!;
			}),
		);

		const [first, second, late] = papers as [Paper, Paper, Paper];
		const sent = await Promise.all(
			[first, second].flatMap((paper) =>
				[a, b, a, b].map((instance) =>
					cast(instance, ballot.id, paper, paper === first ? "for" : "abstain"),
				),
			),
		);
		expect(sent.filter((outcome) => outcome === "counted")).toHaveLength(2);
		expect(sent.filter((outcome) => outcome === "already")).toHaveLength(6);

		// The last vote arrives while the ballot closes: it counts, or it is told that it does not.
		const [lateOutcome, closed] = await Promise.all([
			cast(b, ballot.id, late, "against"),
			close(ballot),
		]);
		expect(["counted", "closed"]).toContain(lateOutcome);
		expect(closed.result!.counts).toEqual({
			for: 1,
			against: lateOutcome === "counted" ? 1 : 0,
			abstain: 1,
		});
		const { for: yes, against, abstain } = closed.result!.counts;
		expect(await source(b)).toContain(`votes: ${yes}/${against}/${abstain}`);
		const left = await database.sql`
			SELECT (SELECT count(*) FROM plugin_tingbok_ballots.spent_token)::int AS tokens,
				(SELECT count(*) FROM plugin_tingbok_ballots.voter WHERE ballot_id = ${ballot.id})::int AS voters`;
		expect(left).toEqual([{ tokens: 0, voters: 0 }]);
	});
});
