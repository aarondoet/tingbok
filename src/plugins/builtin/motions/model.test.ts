import type { SyntaxRoot } from "@tingbok/plugin-sdk";
import { describe, expect, it } from "vitest";
import { parse } from "../../../lib/syntax/parse.ts";
import { createSyntaxRegistry } from "../../../lib/syntax/registry.ts";
import { motionBlock } from "./block.ts";
import {
	motionBlocksOf,
	issuedOnly,
	motionsOf,
	occurrencesOf,
	stateOf,
	talliesOf,
	tallyOf,
	voteTimesOf,
	votersOf,
	votesValue,
} from "./model.ts";

const registry = createSyntaxRegistry([
	{
		pluginId: "builtin:motions",
		contribution: {
			lang: "motion",
			aliases: ["decision"],
			bare: "markdown",
			body: "markdown",
			schema: motionBlock,
		},
	},
]);

const tree = (text: string) =>
	parse(text, registry.parseOptions) as unknown as SyntaxRoot;

const motion = (front: string, body = "Buy a shed", lang = "motion") =>
	`\`\`\`${lang}\n---\n${front}\n---\n${body}\n\`\`\``;

describe("motionsOf", () => {
	it("reads motions, decisions and references with their places", () => {
		const found = motionsOf(
			tree(
				[
					motion(
						'id: M-1\nvotes: 5/1/2\nproposers: ["@anna", Ben]\ncategory: simple',
					),
					"## Money",
					motion(
						"id: M-2\nstatus: accepted",
						"- roof\n- walls #house",
						"decision",
					),
					"See [[M-1]] and [[T-1]].",
					motion("votes: 1/0/0"),
					motion("id: [", "broken"),
				].join("\n\n"),
			),
		);
		expect(
			found.appearances.map((a) => [a.motionId, a.kind, a.agendaIndex]),
		).toEqual([
			["M-1", "occurrence", -1],
			["M-2", "occurrence", 0],
			["M-1", "reference", 0],
		]);
		const [first, second] = occurrencesOf(found);
		expect(first!.values).toEqual({
			votes: "5/1/2",
			category: "simple",
			proposers: ["anna", "Ben"],
			body: "Buy a shed",
		});
		expect(second!.values).toEqual({
			status: "accepted",
			tags: ["house"],
			body: "- roof\n- walls #house",
		});
	});

	it("keeps no motion of an internal part", () => {
		const found = motionsOf(
			tree(`## Staff {internal}\n\n${motion("id: M-1")}\n\n[[M-2]]`),
		);
		expect(found.appearances).toMatchObject([
			{ motionId: "M-2", kind: "reference", access: "internal" },
		]);
	});
});

describe("the vote's time, weighted votes and casting vote", () => {
	it("reads them when they are well formed", () => {
		const found = motionsOf(
			tree(
				[
					motion(
						'id: M-1\nvotes: 5/5/0\nweightedVotes: 60/40/0\ntime: "19:05"\ncasting: for',
					),
					motion(
						'id: M-2\nvotes: 1/0/0\nweightedVotes: 6/4\ntime: "25:00"\ncasting: maybe',
					),
				].join("\n\n"),
			),
		);
		const [first, second] = occurrencesOf(found);
		expect(first!.values).toMatchObject({
			weightedVotes: "60/40/0",
			time: "19:05",
			casting: "for",
		});
		expect(second!.values).not.toHaveProperty("weightedVotes");
		expect(second!.values).not.toHaveProperty("time");
		expect(second!.values).not.toHaveProperty("casting");
	});

	it("counts every named voter as one head without the attendance, and no weights", () => {
		expect(
			talliesOf({ for: ["anna", "ben"], against: ["carl"] }, undefined),
		).toEqual({
			heads: { for: 2, against: 1, abstain: 0 },
		});
	});

	it("collects the times of the votes in a tree, each once", () => {
		expect(
			voteTimesOf(
				motionBlocksOf(
					tree(
						[
							motion('id: M-1\ntime: "19:05"'),
							"> " + motion('id: M-2\ntime: "19:05"').replaceAll("\n", "\n> "),
							motion('id: M-3\ntime: "20:30"', "Paint it", "decision"),
							motion('id: M-4\ntime: "7pm"'),
							motion("id: M-5"),
							"```js\nconst time = 1;\n```",
						].join("\n\n"),
					),
				),
			),
		).toEqual(["19:05", "20:30"]);
	});
});

describe("issuedOnly", () => {
	it("keeps the appearances of issued IDs only, in their order", () => {
		const found = motionsOf(
			tree(
				[
					motion("id: M-1"),
					"## Money",
					motion("id: M-2", "body", "decision"),
					"See [[M-1]] and [[M-3]].",
				].join("\n\n"),
			),
		);
		const kept = issuedOnly(found, new Set(["M-1"]));
		expect(
			kept.appearances.map((entry) => [entry.motionId, entry.kind]),
		).toEqual([
			["M-1", "occurrence"],
			["M-1", "reference"],
		]);
	});

	it("keeps nothing when no ID was issued: a typed ID declares no motion", () => {
		const found = motionsOf(tree(motion("id: M-9")));
		expect(issuedOnly(found, new Set()).appearances).toEqual([]);
	});
});

describe("stateOf", () => {
	it("inherits what a later occurrence leaves out", () => {
		expect(stateOf([])).toEqual({ proposers: [], tags: [], body: "" });
		expect(
			stateOf([
				{ votes: "1/1/0", proposers: ["anna"], body: "Shed" },
				{ status: "accepted", votes: "3/1/0" },
			]),
		).toEqual({
			status: "accepted",
			votes: "3/1/0",
			proposers: ["anna"],
			tags: [],
			body: "Shed",
		});
	});
});

describe("votes", () => {
	it("reads the compact form and the names per option", () => {
		expect(votesValue("5/1/2")).toBe("5/1/2");
		expect(votesValue("5/1")).toBeUndefined();
		expect(votesValue([1])).toBeUndefined();
		expect(votesValue({ other: 1 })).toBeUndefined();
		expect(votesValue({ for: ["@a", "b"], against: [], abstain: "M" })).toEqual(
			{
				for: ["a", "b"],
				against: [],
				abstain: "M",
			},
		);
		expect(votersOf("1/0/0")).toEqual([]);
		expect(votersOf({ for: ["a"], abstain: ["b"] })).toEqual([
			["for", "a"],
			["abstain", "b"],
		]);
	});

	it("counts them without guests", () => {
		expect(tallyOf("5/1/2")).toEqual({ for: 5, against: 1, abstain: 2 });
		expect(tallyOf("M/1/2")).toEqual({ for: "M", against: 1, abstain: 2 });
		expect(tallyOf("1/M/2")).toBeUndefined();
		expect(tallyOf("1/2/M")).toBeUndefined();
		expect(tallyOf({ for: "M" })).toBeUndefined();
		expect(
			tallyOf({ for: ["a", "guest"], against: ["b"] }, (n) => n === "guest"),
		).toEqual({ for: 1, against: 1, abstain: 0 });
	});
});

describe("the text of a motion", () => {
	it("keeps links, line breaks and image descriptions, and drops HTML", () => {
		const text = [
			"```motion",
			"---",
			"id: M-1",
			"---",
			"See [[M-2]] <span>now</span>\\",
			"![the plan](plan.png) and ![](x.png)",
			"```",
		].join("\n");
		const [first] = occurrencesOf(motionsOf(tree(text)));
		expect(first!.values.body).toBe("See [[M-2]] now\nthe plan and");
	});

	it("reads no fields from front matter it cannot parse", () => {
		const text = "```motion\n---\nid: [\n---\nText\n```\n";
		expect(occurrencesOf(motionsOf(tree(text)))).toEqual([]);
	});
});

describe("a tally without a guest list", () => {
	it("counts every listed voter", () => {
		expect(tallyOf({ for: ["a", "b"] })).toEqual({
			for: 2,
			against: 0,
			abstain: 0,
		});
	});
});

describe("a tree made by hand", () => {
	it("reads blocks and nodes that lack what a parser would give them", () => {
		const made = {
			type: "root",
			children: [
				{ type: "block", lang: "motion", access: "public", frontMatter: {} },
				{
					type: "block",
					lang: "motion",
					access: "public",
					frontMatter: { data: { id: "M-1" } },
					children: [{ type: "image" }, { type: "thematicBreak" }],
				},
			],
		} as unknown as SyntaxRoot;
		const found = occurrencesOf(motionsOf(made));
		expect(found.map((entry) => entry.motionId)).toEqual(["M-1"]);
		expect(found[0]!.values.body).toBe(undefined);
		expect(motionBlocksOf(made)).toEqual([{}, { id: "M-1" }]);
	});
});
