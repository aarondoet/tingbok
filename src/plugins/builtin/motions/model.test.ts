import type { SyntaxRoot } from "@tingbok/plugin-sdk";
import { describe, expect, it } from "vitest";
import { parse } from "../../../lib/syntax/parse.ts";
import { createSyntaxRegistry } from "../../../lib/syntax/registry.ts";
import { motionBlock } from "./block.ts";
import {
	motionsOf,
	occurrencesOf,
	stateOf,
	tallyOf,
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
