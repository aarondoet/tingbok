/*
 * What other plugins have to say about decisions: a rule of their own for an outcome, reasons against deciding, and
 * the exports that read motions and decide them.
 */
import {
	definePlugin,
	defineServer,
	type MotionLintData,
	type PluginId,
	syntaxContributions,
	type SyntaxRoot,
} from "@tingbok/plugin-sdk";
import {
	createTestHost,
	databaseFromEnv,
	type TestProtocol,
} from "@tingbok/plugin-sdk/testing";
import { fileURLToPath } from "node:url";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { indexableTree } from "../../../lib/server/indexer/project.ts";
import { agendaOf } from "../../../lib/syntax/agenda.ts";
import { parse } from "../../../lib/syntax/parse.ts";
import { createSyntaxRegistry } from "../../../lib/syntax/registry.ts";
import { issueIds } from "../../../../tests/helpers/issued-ids.ts";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import en from "./messages/en.json" with { type: "json" };
import type { CardDto } from "./actions.ts";
import type { Category } from "./category.ts";
import manifest from "./manifest.ts";
import { MOTION_SEQUENCE } from "./schema.ts";
import server from "./server.ts";
import { issueId } from "./service.ts";
import type { MotionOutcome, MotionsExports, MotionVote } from "./types.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_motions_", Object.keys(en)),
);

const MOTIONS = "builtin:motions" as PluginId;
const EDITOR = { kind: "user", id: "u-editor" } as const;
const READER = { kind: "user", id: "u-reader" } as const;

/** The rule plugin's answers, set by each test. */
const rule: {
	outcome: (vote: MotionVote) => MotionOutcome | undefined;
	refuse: (decision: Record<string, unknown>) => string | undefined;
} = { outcome: () => undefined, refuse: () => undefined };
/** What it was asked about decisions. */
const asked: Record<string, unknown>[] = [];
beforeEach(() => {
	rule.outcome = () => undefined;
	rule.refuse = () => undefined;
	asked.length = 0;
});

const message = (text: string) =>
	Object.assign(() => text, { key: text }) as never;
const rules = {
	manifest: definePlugin({
		id: "example:rules",
		version: "1.0.0",
		apiVersion: "^0.0.0",
		title: message("Rules"),
		description: message("Rules"),
	}),
	server: defineServer({
		manifest: {},
		actions: {},
		setup: (ctx) => {
			ctx.hooks.resolve("builtin:motions/motion.outcome", (vote) =>
				rule.outcome(vote),
			);
			ctx.hooks.collect("builtin:motions/motion.before-decide", (decision) => {
				asked.push(decision);
				const reason = rule.refuse(decision);
				return reason === undefined ? undefined : { reason: message(reason) };
			});
		},
	}) as never,
};

const majority = (key: string, autoApply = false): Category => ({
	key,
	label: key,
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
	autoApply,
});

const registry = createSyntaxRegistry(
	syntaxContributions(manifest).map((contribution) => ({
		pluginId: MOTIONS,
		contribution,
	})),
);
const protocols: TestProtocol[] = [];
/** A protocol with the given motions, each the lines of its front matter. */
function protocol(
	id: string,
	date: string,
	typeId: string,
	...motions: string[]
): TestProtocol {
	const source = motions
		.map((front) => `\`\`\`motion\n---\n${front}\n---\nBuy a shed\n\`\`\``)
		.join("\n\n");
	const tree = parse(source, registry.parseOptions);
	const indexed = indexableTree(tree, registry) as SyntaxRoot;
	const made: TestProtocol = {
		id,
		slug: id,
		title: id,
		typeId,
		date,
		status: "draft",
		publicText: source,
		internalText: source,
		tree: indexed,
		agenda: agendaOf(tree) as never,
		blocks: (
			indexed.children as unknown as {
				access: "public";
				frontMatter: { data: Record<string, unknown> };
			}[]
		).map((node) => ({
			lang: "motion",
			pluginId: MOTIONS,
			access: node.access,
			data: node.frontMatter.data,
			body: "",
		})),
	};
	protocols.push(made);
	return made;
}

const database = await useTestDatabase();
const host = await createTestHost({
	plugins: [
		{
			manifest,
			server: server as never,
			migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
		},
		rules,
	],
	database: databaseFromEnv(database.env),
	settings: {
		[MOTIONS]: { categories: [majority("simple"), majority("auto", true)] },
	},
	protocols,
	protocolAccess: { edit: ["u-editor"] },
	types: [
		{ id: "board", name: "Board", shortName: "BM" },
		{ id: "club", name: "Club", shortName: "CL" },
	],
});
afterAll(() => host.close());

await issueIds({
	admin: host.admin,
	sequence: MOTION_SEQUENCE,
	ids: Array.from({ length: 12 }, (_, index) => `M-${index + 1}`),
	issue: () => host.db(MOTIONS).transaction((tx) => issueId(tx, "p")),
});

const call = <T = unknown>(name: string, input: Record<string, unknown>) =>
	host.as(EDITOR, () =>
		host.db(MOTIONS).transaction(
			async (tx) =>
				(await host.action(MOTIONS, name)!.def.handler(input as never, {
					db: tx,
					actor: EDITOR as never,
				})) as T,
		),
	);
async function fire(point: string, payload: Record<string, unknown>) {
	await host
		.db(MOTIONS)
		.transaction((tx) => host.hooks.run(point as never, payload, { tx }));
	await host.deliverEvents();
}
const compile = (p: TestProtocol) =>
	fire("protocol.compiled", { protocolId: p.id, typeId: p.typeId });
const motions = () => host.exportsOf(MOTIONS) as MotionsExports;
const dataOf = (p: TestProtocol, id: string) =>
	p.blocks!.find((block) => block.data.id === id)!.data;

describe("a rule of another plugin", () => {
	const meeting = protocol(
		"p-rule",
		"2026-03-02",
		"board",
		"id: M-1\nvotes: 2/1/0\ncategory: simple",
		"id: M-2\nvotes: 5/0/0\ncategory: auto",
		"id: M-3\nvotes: 1/0/0",
		"id: M-4",
	);
	const cardOf = (id: string) =>
		call<CardDto>("card", {
			protocolId: "p-rule",
			attributes: dataOf(meeting, id),
		});

	it("is told the vote and what the category proposes, and decides in its place", async () => {
		const votes: MotionVote[] = [];
		rule.outcome = (vote) => {
			votes.push(vote);
			return {
				status: "declined",
				reason: "  Not a majority\n of both chambers. ",
			};
		};
		expect((await cardOf("M-1")).outcome).toEqual({
			custom: true,
			status: "declined",
			note: "Not a majority of both chambers.",
		});
		expect(votes).toEqual([
			{
				protocolId: "p-rule",
				typeId: "board",
				motionId: "M-1",
				category: "simple",
				votes: "2/1/0",
				tally: { for: 2, against: 1, abstain: 0 },
				proposed: "accepted",
			},
		]);
		await expect(
			call("apply", { protocolId: "p-rule", id: "M-1" }),
		).resolves.toEqual({ changed: true });
		expect(dataOf(meeting, "M-1")).toEqual({
			id: "M-1",
			votes: "2/1/0",
			category: "simple",
			status: "declined",
			rationale: "Not a majority of both chambers.",
		});
		// What is decided is not judged again, and a motion without votes never.
		votes.length = 0;
		expect((await cardOf("M-1")).rationale).toBe(
			"Not a majority of both chambers.",
		);
		expect((await cardOf("M-4")).outcome).toBeUndefined();
		expect(votes).toEqual([]);
		// Votes that nobody can count are left for the rule to read.
		await call("card", {
			protocolId: "p-rule",
			attributes: { votes: "1/M/0" },
		});
		expect(votes).toEqual([
			{ protocolId: "p-rule", typeId: "board", votes: "1/M/0" },
		]);
	});

	it("can say that there is no outcome yet, which nothing applies", async () => {
		rule.outcome = () => ({ reason: "The second reading is missing." });
		expect((await cardOf("M-2")).outcome).toEqual({
			custom: true,
			note: "The second reading is missing.",
		});
		await fire("protocol.before-compile", {
			protocolId: "p-rule",
			typeId: "board",
		});
		expect(dataOf(meeting, "M-2").status).toBeUndefined();
	});

	it("decides a motion without a category on request, but not by itself", async () => {
		rule.outcome = ({ motionId }) =>
			motionId === "M-3" ? { status: "accepted" } : undefined;
		await fire("protocol.before-compile", {
			protocolId: "p-rule",
			typeId: "board",
		});
		// The category that applies itself still does.
		expect(dataOf(meeting, "M-2").status).toBe("accepted");
		expect(dataOf(meeting, "M-3").status).toBeUndefined();
		await call("apply", { protocolId: "p-rule", id: "M-3" });
		expect(dataOf(meeting, "M-3")).toEqual({
			id: "M-3",
			votes: "1/0/0",
			status: "accepted",
		});
	});
});

describe("a reason against a decision", () => {
	const meeting = protocol(
		"p-veto",
		"2026-04-06",
		"board",
		"id: M-5\nvotes: 2/1/0\ncategory: simple",
		"id: M-6\nvotes: 5/0/0\ncategory: auto",
		"id: M-7\nstatus: accepted",
		"status: declined",
		"votes: 1/0/0\ncategory: auto",
	);

	it("refuses the button, the form and another plugin, and says why", async () => {
		rule.refuse = () => "The budget is not approved.";
		await expect(
			call("apply", { protocolId: "p-veto", id: "M-5" }),
		).rejects.toThrow("The budget is not approved.");
		await expect(
			call("record", { protocolId: "p-veto", id: "M-5", status: "accepted" }),
		).rejects.toThrow("The budget is not approved.");
		await expect(
			host.as(EDITOR, () =>
				motions().setStatus({
					protocolId: "p-veto",
					motionId: "M-5",
					status: "accepted",
				}),
			),
		).rejects.toThrow("The budget is not approved.");
		const decision = {
			protocolId: "p-veto",
			typeId: "board",
			motionId: "M-5",
			status: "accepted",
			userId: "u-editor",
		};
		expect(asked).toEqual([
			{ ...decision, by: "user" },
			{ ...decision, by: "user" },
			{ ...decision, by: "plugin" },
		]);
		expect(dataOf(meeting, "M-5").status).toBeUndefined();
	});

	it("leaves a motion open that would decide itself, also one without a number", async () => {
		rule.refuse = () => "No.";
		const before = () =>
			fire("protocol.before-compile", {
				protocolId: "p-veto",
				typeId: "board",
			});
		await before();
		expect(asked).toEqual([
			{
				protocolId: "p-veto",
				typeId: "board",
				motionId: "M-6",
				status: "accepted",
				by: "automatic",
			},
			{
				protocolId: "p-veto",
				typeId: "board",
				status: "accepted",
				by: "automatic",
			},
		]);
		expect(dataOf(meeting, "M-6").status).toBeUndefined();
		// One refusal does not keep the others from being decided.
		rule.refuse = ({ motionId }) => (motionId === "M-6" ? "No." : undefined);
		await before();
		expect(dataOf(meeting, "M-6").status).toBeUndefined();
		expect(meeting.blocks!.at(-1)!.data.status).toBe("accepted");
	});

	it("does not stand against taking a status back or recording votes", async () => {
		rule.refuse = () => "No.";
		await call("record", { protocolId: "p-veto", id: "M-5", votes: "3/0/0" });
		await call("record", { protocolId: "p-veto", id: "M-5", status: "open" });
		expect(asked).toEqual([]);
	});

	it("reaches the lint for a status that was typed", async () => {
		rule.refuse = ({ motionId }) =>
			motionId === "M-7" ? "The budget is not approved." : undefined;
		const [found] = (await host.hooks.run("lint.occurrences", {
			protocolId: "p-veto",
			actor: EDITOR,
		})) as { data: MotionLintData }[];
		expect(found!.data.refused).toEqual({
			"M-7": { status: "accepted", reason: "The budget is not approved." },
		});
		expect(asked).toHaveLength(1);
		rule.refuse = () => undefined;
		const [agreed] = (await host.hooks.run("lint.occurrences", {
			protocolId: "p-veto",
			actor: EDITOR,
		})) as { data: MotionLintData }[];
		expect(agreed!.data.refused).toBeUndefined();
		asked.pop();
		expect(asked).toEqual([
			{
				protocolId: "p-veto",
				typeId: "board",
				motionId: "M-7",
				status: "accepted",
				by: "text",
			},
		]);
	});
});

describe("the rationale of a decision", () => {
	const meeting = protocol(
		"p-reason",
		"2026-05-04",
		"board",
		"id: M-8\nstatus: accepted\nrationale: Two thirds were needed.",
	);
	const later = protocol(
		"p-later",
		"2026-06-01",
		"board",
		"id: M-8",
		"id: M-8\nstatus: declined",
	);
	const record = (over: Record<string, unknown>) =>
		call("record", { protocolId: "p-reason", id: "M-8", ...over });

	it("is stored and inherited until another status is written", async () => {
		await compile(meeting);
		await expect(
			host.as(EDITOR, () => motions().get("M-8")),
		).resolves.toMatchObject({
			status: "accepted",
			rationale: "Two thirds were needed.",
		});
		await expect(call("get", { id: "M-8" })).resolves.toMatchObject({
			motion: { rationale: "Two thirds were needed." },
		});
		for (const { load } of host.surfaces(MOTIONS).views) {
			await expect(
				load(
					{
						protocolId: "p-reason",
						version: "public",
						blocks: [{ attributes: dataOf(meeting, "M-8"), body: "" }],
					},
					READER,
				),
			).resolves.toMatchObject([{ rationale: "Two thirds were needed." }]);
		}
		await compile(later);
		const now = await host.as(EDITOR, () => motions().get("M-8"));
		expect(now!.status).toBe("declined");
		expect(now!.rationale).toBeUndefined();
	});

	it("is recorded with the vote and goes with its status", async () => {
		await record({ rationale: "The chair decided." });
		expect(dataOf(meeting, "M-8").rationale).toBe("The chair decided.");
		await record({ rationale: null });
		expect(dataOf(meeting, "M-8")).toEqual({ id: "M-8", status: "accepted" });
		await record({ status: "declined", rationale: "A tie." });
		expect(dataOf(meeting, "M-8")).toMatchObject({
			status: "declined",
			rationale: "A tie.",
		});
		await record({ status: "accepted" });
		expect(dataOf(meeting, "M-8")).toEqual({ id: "M-8", status: "accepted" });
		await record({ status: "open", rationale: "Never written." });
		expect(dataOf(meeting, "M-8")).toEqual({ id: "M-8" });
	});
});

describe("the vote categories for other plugins", () => {
	const all = { heads: 9, weight: 12 };
	const judge = async (
		key: string,
		votes: { for: number; against: number; abstain: number },
		over: object = {},
	) => {
		const { rule } = (await motions().categories()).find(
			(category) => category.key === key,
		)!;
		const heads = votes.for + votes.against + votes.abstain;
		return motions().judgeVote({
			rule,
			votes,
			present: { heads, weight: heads },
			members: all,
			...over,
		});
	};
	const inSettings = (rule: object) =>
		host.settingsOf(MOTIONS)!.global.set(
			{
				categories: [{ key: "rule", label: "A rule", rule, autoApply: false }],
			} as never,
			{} as never,
		);
	const majority = {
		kind: "share",
		basis: "cast",
		threshold: { num: 1, den: 2, strict: true },
		abstentions: "ignore",
	};

	it("judges a vote that was taken elsewhere, with a tie declined", async () => {
		const before = await host.settingsOf(MOTIONS)!.global.get();
		try {
			await inSettings({ conditions: [majority], tie: "chair" });
			expect(await motions().categories()).toEqual([
				expect.objectContaining({
					key: "rule",
					label: "A rule",
					weighted: false,
				}),
			]);
			expect(await judge("rule", { for: 3, against: 1, abstain: 5 })).toEqual({
				status: "accepted",
			});
			expect(await judge("rule", { for: 3, against: 3, abstain: 0 })).toEqual({
				status: "declined",
			});

			// "Members present" are those who voted, "all members" those who may vote.
			await inSettings({
				conditions: [{ ...majority, basis: "members" }],
				quorum: { meeting: true },
			});
			expect(await judge("rule", { for: 4, against: 0, abstain: 0 })).toEqual({
				status: "declined",
			});
			await inSettings({ conditions: [majority], quorum: { min: 5 } });
			expect(await judge("rule", { for: 4, against: 0, abstain: 0 })).toEqual({
				status: undefined,
				reason: "quorum",
			});
			await inSettings({
				conditions: [majority],
				quorum: { min: 5, presumed: true },
			});
			expect(await judge("rule", { for: 4, against: 0, abstain: 0 })).toEqual({
				status: "accepted",
				belowQuorum: true,
			});

			await inSettings({ conditions: [{ ...majority, weighted: true }] });
			expect((await motions().categories())[0]!.weighted).toBe(true);
			expect(
				await judge(
					"rule",
					{ for: 1, against: 2, abstain: 0 },
					{ weights: { for: 5, against: 2, abstain: 0 } },
				),
			).toEqual({ status: "accepted" });
		} finally {
			await host.settingsOf(MOTIONS)!.global.set(before as never, {} as never);
		}
	});
});

describe("the exports that read and decide", () => {
	const meeting = protocol(
		"p-read",
		"2026-07-06",
		"club",
		"id: M-9\nproposers: ['@anna']\ntags: [garden]\nvotes: 2/1/0\ncategory: simple",
		"id: M-10\nstatus: declined",
	);
	const ids = (query?: Parameters<MotionsExports["list"]>[0]) =>
		host.as(READER, async () =>
			(await motions().list(query)).map((found) => found.id),
		);

	it("reads what the caller sees, the newest first", async () => {
		await compile(meeting);
		await expect(host.as(READER, () => motions().get("M-9"))).resolves.toEqual({
			id: "M-9",
			typeId: "club",
			votes: "2/1/0",
			category: "simple",
			proposers: ["anna"],
			tags: ["garden"],
			body: "Buy a shed",
			draft: true,
			createdOn: "2026-07-06",
			outside: false,
			protocolIds: ["p-read"],
		});
		await expect(ids()).resolves.toEqual(["M-10", "M-9", "M-8"]);
		await expect(ids({ status: ["undecided"] })).resolves.toEqual(["M-9"]);
		await expect(ids({ category: ["simple"] })).resolves.toEqual(["M-9"]);
		await expect(ids({ proposer: ["@Anna"] })).resolves.toEqual(["M-9"]);
		await expect(ids({ tag: ["#garden", "roof"] })).resolves.toEqual(["M-9"]);
		await expect(ids({ typeIds: ["board"] })).resolves.toEqual(["M-8"]);
		await expect(ids({ protocolId: "p-read" })).resolves.toEqual([
			"M-10",
			"M-9",
		]);
		await expect(ids({ ids: ["M-10", "M-404"] })).resolves.toEqual(["M-10"]);
	});

	it("tells nothing to somebody without the permission to see motions", async () => {
		await expect(
			host.as({ kind: "anonymous" }, () => motions().list()),
		).resolves.toEqual([]);
		await expect(
			host.as({ kind: "anonymous" }, () => motions().get("M-9")),
		).resolves.toBeUndefined();
	});

	it("decides a motion with its rationale, and takes the decision back", async () => {
		const decide = (over: Record<string, unknown>) =>
			host.as(EDITOR, () =>
				motions().setStatus({
					protocolId: "p-read",
					motionId: "M-9",
					...over,
				} as never),
			);
		await expect(
			decide({ status: "accepted", rationale: "By both chambers." }),
		).resolves.toEqual({ found: true });
		expect(dataOf(meeting, "M-9")).toMatchObject({
			status: "accepted",
			rationale: "By both chambers.",
		});
		await expect(decide({ status: "open" })).resolves.toEqual({ found: true });
		expect(dataOf(meeting, "M-9").status).toBeUndefined();
		expect(dataOf(meeting, "M-9").rationale).toBeUndefined();
		await expect(
			decide({ motionId: "M-404", status: "accepted" }),
		).resolves.toEqual({ found: false });
		await expect(
			decide({ protocolId: "p-404", status: "accepted" }),
		).resolves.toEqual({ found: false });
	});
});
