import {
	type RuleContext,
	syntaxContributions,
	type SyntaxRoot,
} from "@tingbok/plugin-sdk";
import { describe, expect, it } from "vitest";
import { Temporal } from "#lib/time/temporal.ts";
import { createSyntaxRegistry } from "../../../lib/syntax/registry.ts";
import { parse } from "../../../lib/syntax/parse.ts";
import { lintRoot } from "../../../lib/syntax/lint.ts";
import { outsideProposerGroup, voteTotal } from "./lint.ts";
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
		motions: {
			type: { proposerGroup },
			...(registered ? { people } : {}),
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
		expect(outsideProposerGroup(tree(text), {} as RuleContext)).toEqual([]);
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
								motions: {
									categories: [],
									type: { majorityPlaceholder: false, proposerGroup: true },
									available: { present: false, members: false },
									inheritedCategories: {},
									people,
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
