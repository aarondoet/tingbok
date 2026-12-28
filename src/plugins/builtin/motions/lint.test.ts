import {
	type RuleContext,
	syntaxContributions,
	type SyntaxRoot,
} from "@tingbok/plugin-sdk";
import { describe, expect, it } from "vitest";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { createSyntaxRegistry } from "../../../lib/syntax/registry.ts";
import { parse } from "../../../lib/syntax/parse.ts";
import { lintRoot } from "../../../lib/syntax/lint.ts";
import {
	BELOW_QUORUM_RULE,
	belowQuorum,
	CASTING_RULE,
	castingVote,
	decisionRefused,
	outsideProposerGroup,
	REFUSED_RULE,
	voteTotal,
	WEIGHTED_VOTES_RULE,
	weightedVotes,
} from "./lint.ts";
import manifest from "./manifest.ts";

const registry = createSyntaxRegistry(
	syntaxContributions(manifest).map((contribution) => ({
		pluginId: "builtin:motions",
		contribution,
	})),
);

const tree = (text: string) =>
	parse(text, registry.parseOptions) as unknown as SyntaxRoot;

const people = [
	{
		handle: "anna",
		name: "Anna",
		kind: "member" as const,
		inProposerGroup: true,
	},
	{
		handle: "bea",
		name: "Bea",
		kind: "member" as const,
		inProposerGroup: false,
	},
	{ handle: "gus", name: "Gus", kind: "guest" as const },
];

const context = (proposerGroup: boolean, registered = true) =>
	({
		data: {
			"builtin:motions": {
				type: { proposerGroup },
				...(registered ? { people } : {}),
			},
		},
	}) as unknown as RuleContext;

const motion = (front: string) =>
	`\`\`\`motion\n---\n${front}\n---\nText\n\`\`\`\n`;

describe("outside the proposer group", () => {
	const text = motion("proposers: [anna, bea, nobody]");

	it("names the proposer who is not in the group, and no one the registry does not know", () => {
		expect(outsideProposerGroup(tree(text), context(true))).toMatchObject([
			{
				ruleId: "builtin:motions/outside-proposer-group",
				anchor: { startLine: 1 },
				message: { inputs: { name: "Bea" } },
			},
		]);
	});

	it("says nothing without a group, without people or without proposers", () => {
		expect(outsideProposerGroup(tree(text), context(false))).toEqual([]);
		expect(outsideProposerGroup(tree(text), context(true, false))).toEqual([]);
		expect(
			outsideProposerGroup(tree(motion("status: accepted")), context(true)),
		).toEqual([]);
		expect(
			outsideProposerGroup(tree(text), { data: {} } as unknown as RuleContext),
		).toEqual([]);
	});
});

describe("vote totals", () => {
	const protocol = (votes: string) =>
		`---\nattendees: [anna, bea, gus]\n---\n\n${motion(`votes: ${votes}`)}`;

	it("hints at more votes than attending members, guests left out", () => {
		expect(voteTotal(tree(protocol("2/1/0")), context(false))).toMatchObject([
			{
				ruleId: "builtin:motions/vote-total",
				message: { inputs: { total: 3, members: 2 } },
			},
		]);
		expect(
			voteTotal(
				tree(protocol("{for: [anna, bea], against: [gus]}")),
				context(false),
			),
		).toHaveLength(1);
	});

	it.each(["1/1/0", "M/0/0", "nonsense"])("says nothing for %s", (votes) => {
		expect(voteTotal(tree(protocol(votes)), context(false))).toEqual([]);
	});

	it("says nothing without attendees or with front matter it cannot read", () => {
		expect(voteTotal(tree(motion("votes: 9/0/0")), context(false))).toEqual([]);
		expect(
			voteTotal(
				tree(`---\n: [\n---\n\n${motion("votes: 9/0/0")}`),
				context(false),
			),
		).toEqual([]);
	});
});

describe("blocks the rules cannot read", () => {
	it("skips a proposer that is no name, and a block with empty front matter", () => {
		expect(
			outsideProposerGroup(
				tree(motion("proposers: [7]") + "\n```motion\n---\n---\nx\n```\n"),
				context(true),
			),
		).toEqual([]);
	});
});

describe("votes below the quorum", () => {
	const quorate = (below: string[] | undefined) =>
		({
			data: {
				"builtin:motions": {
					...(below === undefined ? {} : { belowQuorum: below }),
				},
			},
		}) as unknown as RuleContext;

	it("warns about a vote the server found below the quorum", () => {
		const text = [
			motion("id: M-1\nvotes: 1/0/0"),
			motion("id: M-2\nvotes: 1/0/0"),
			motion("id: M-3"),
			motion("votes: 1/0/0"),
		].join("\n");
		expect(belowQuorum(tree(text), quorate(["M-1", "M-3"]))).toEqual([
			{
				ruleId: BELOW_QUORUM_RULE,
				anchor: expect.any(Object),
				message: {
					key: "plugin_builtin_motions_vote_below_quorum",
					inputs: { id: "M-1" },
				},
			},
		]);
		expect(belowQuorum(tree(text), quorate(undefined))).toEqual([]);
		expect(
			belowQuorum(tree(text), { data: {} } as unknown as RuleContext),
		).toEqual([]);
	});
});

describe("a decision that another plugin refuses", () => {
	const refusing = (refused: Record<string, unknown> | undefined) =>
		({
			data: {
				"builtin:motions": refused === undefined ? {} : { refused },
			},
		}) as unknown as RuleContext;
	const text = [
		motion("id: M-1\nstatus: accepted"),
		motion("id: M-2\nstatus: declined"),
		motion("id: M-3\nstatus: accepted"),
		motion("id: toString\nstatus: accepted"),
		motion("status: accepted"),
	].join("\n");

	it("is an error with the reason, while the refused status stands there", () => {
		const reason = "The budget is not approved.";
		expect(
			decisionRefused(
				tree(text),
				refusing({
					"M-1": { status: "accepted", reason },
					// Changed since the server was asked.
					"M-2": { status: "accepted", reason },
				}),
			),
		).toEqual([
			{
				ruleId: REFUSED_RULE,
				anchor: expect.any(Object),
				message: {
					key: "plugin_builtin_motions_decision_refused",
					inputs: { id: "M-1", reason },
				},
			},
		]);
		const rule = syntaxContributions(manifest)
			.flatMap((contribution) => contribution.lintRules ?? [])
			.find((entry) => entry.id === REFUSED_RULE);
		expect(rule!.level).toBe("error");
	});

	it("says nothing when nobody refuses", () => {
		expect(decisionRefused(tree(text), refusing(undefined))).toEqual([]);
		expect(
			decisionRefused(tree(text), { data: {} } as unknown as RuleContext),
		).toEqual([]);
	});
});

describe("the casting vote", () => {
	const categories = [
		{ key: "chair", castingVote: true },
		{ key: "plain" },
		{ key: "shares", castingVote: true, weighted: true },
	];
	const withCategories = (defaultCategory?: string) =>
		({
			data: {
				"builtin:motions": {
					categories,
					type: defaultCategory === undefined ? {} : { defaultCategory },
					inheritedCategories: { "M-9": "plain" },
				},
			},
		}) as unknown as RuleContext;
	const messages = (text: string, ctx = withCategories("chair")) =>
		castingVote(tree(text), ctx).map((found) => {
			expect(found.ruleId).toBe(CASTING_RULE);
			// The motion the warning is anchored to, by the ID its text gives.
			const { start, end } = found.anchor!.offsets!;
			const id = /id: (M-\d+)/.exec(text.slice(start, end))?.[1] ?? "new";
			return [id, found.message.key];
		});

	it("warns where the category allows none, and where the votes are not tied", () => {
		expect(
			messages(
				[
					motion("id: M-1\nvotes: 2/2/1\ncasting: for"),
					motion("id: M-2\nvotes: 3/2/0\ncasting: for"),
					motion("id: M-3\nvotes: 2/2/0\ncasting: for\ncategory: plain"),
					// Inherits its category from an earlier occurrence.
					motion("id: M-9\nvotes: 2/2/0\ncasting: against"),
					motion("id: M-4\nvotes: 3/2/0"),
				].join("\n"),
			),
		).toEqual([
			["M-2", "plugin_builtin_motions_casting_no_tie"],
			["M-3", "plugin_builtin_motions_casting_not_allowed"],
			["M-9", "plugin_builtin_motions_casting_not_allowed"],
		]);
	});

	it("reads a weighted category's tie from the votes by weight, and leaves alone what it cannot tell", () => {
		expect(
			messages(
				[
					motion(
						"id: M-1\nvotes: 3/2/0\nweightedVotes: 4/4/0\ncasting: for\ncategory: shares",
					),
					motion(
						"id: M-2\nvotes: 2/2/0\nweightedVotes: 5/4/0\ncasting: for\ncategory: shares",
					),
					// Named votes without weights, `M`, and a category nobody knows.
					motion(
						"id: M-3\nvotes: { for: [anna], against: [bea, gus] }\ncasting: for\ncategory: shares",
					),
					motion("id: M-4\nvotes: M/2/0\ncasting: for"),
					motion("id: M-5\nvotes: 3/2/0\ncasting: for\ncategory: gone"),
					motion("votes: 3/2/0\ncasting: for"),
				].join("\n"),
			),
		).toEqual([
			["M-2", "plugin_builtin_motions_casting_no_tie"],
			["new", "plugin_builtin_motions_casting_no_tie"],
		]);
		expect(
			messages(motion("id: M-1\nvotes: 3/2/0\ncasting: for"), withCategories()),
		).toEqual([]);
		expect(
			castingVote(tree(motion("casting: for")), {
				data: {},
			} as unknown as RuleContext),
		).toEqual([]);
	});
});

describe("votes by weight", () => {
	it("warns where the category counts no weights, and leaves an unknown category to another rule", () => {
		const ctx = {
			data: {
				"builtin:motions": {
					categories: [{ key: "plain" }, { key: "shares", weighted: true }],
					type: { defaultCategory: "plain" },
					inheritedCategories: {},
				},
			},
		} as unknown as RuleContext;
		const text = [
			motion("id: M-1\nvotes: 2/1/0\nweightedVotes: 5/1/0"),
			motion("id: M-2\nvotes: 2/1/0\nweightedVotes: 5/1/0\ncategory: shares"),
			motion("id: M-3\nvotes: 2/1/0\nweightedVotes: 5/1/0\ncategory: gone"),
			motion("id: M-4\nvotes: 2/1/0"),
		].join("\n");
		const found = weightedVotes(tree(text), ctx);
		expect(found).toHaveLength(1);
		expect(found[0]).toMatchObject({
			ruleId: WEIGHTED_VOTES_RULE,
			message: { key: "plugin_builtin_motions_weighted_votes_unused" },
		});
		expect(
			text.slice(
				found[0]!.anchor!.offsets!.start,
				found[0]!.anchor!.offsets!.end,
			),
		).toContain("id: M-1");
		expect(
			weightedVotes(tree(text), { data: {} } as unknown as RuleContext),
		).toEqual([]);
	});
});

describe("the rules inside the lint", () => {
	it.each([true, false])(
		"run with the data of the motion rules (%s)",
		(given) => {
			const text = motion("proposers: [bea]");
			const found = lintRoot(parse(text, registry.parseOptions), text, {
				registry,
				context: {
					locale: "en",
					timeZone: "UTC",
					directory: [],
					attendees: [],
					earlierOccurrences: [],
					attachments: [],
					...(given
						? {
								data: {
									"builtin:motions": {
										categories: [],
										type: { majorityPlaceholder: false, proposerGroup: true },
										available: { present: false, members: false },
										inheritedCategories: {},
										people,
									},
								},
							}
						: {}),
				},
				rules: {
					protocol: {
						id: "p",
						date: Temporal.PlainDate.from("2026-01-01"),
						status: "draft",
					},
					type: { id: "t", shortName: "T" },
					settings: {},
				},
			});
			expect(
				found.some(
					(entry) => entry.ruleId === "builtin:motions/outside-proposer-group",
				),
			).toBe(given);
		},
	);
});
