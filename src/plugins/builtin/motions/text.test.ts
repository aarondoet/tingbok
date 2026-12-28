import { describe, expect, it, vi } from "vitest";
import * as v from "valibot";
import { getTableConfig } from "drizzle-orm/pg-core";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import en from "./messages/en.json" with { type: "json" };
import { votesSchema } from "./block.ts";
import { isWeighted, legacyToRule, populationsOf } from "./category.ts";
import { votesText } from "./labels.ts";
import manifest from "./manifest.ts";
import { referenceLink, syntaxContributions } from "@tingbok/plugin-sdk";
import * as schema from "./schema.ts";
import { sheetHead, sheetPage } from "./sheet.ts";
import { comparePlaces } from "./view.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_motions_", Object.keys(en)),
);

describe("votes that list voters", () => {
	it("name each voter once per choice, whatever the case or the @", () => {
		expect(v.is(votesSchema, { for: ["anna", "bea"] })).toBe(true);
		expect(v.is(votesSchema, { for: ["@Anna", "anna"] })).toBe(false);
	});

	it("read as their numbers, a missing choice as none", () => {
		expect(votesText({ for: ["anna", "bea"], against: "M" })).toContain(
			"votes_text",
		);
	});
});

describe("the head counts a rule reads", () => {
	it("counts an abstention limit without a basis against the votes cast", () => {
		expect(
			populationsOf(
				legacyToRule({
					basis: "cast",
					threshold: { num: 1, den: 2 },
					abstentions: "ignore",
					maxAbstention: { num: 1, den: 2 },
				}),
			),
		).toEqual({ present: false, members: false });
	});

	it("reads the bases of the conditions and the quorum", () => {
		const share = {
			kind: "share",
			basis: "cast",
			threshold: { num: 1, den: 2 },
			abstentions: "ignore",
		} as const;
		expect(
			populationsOf({
				conditions: [
					share,
					{ kind: "abstentions", max: { num: 1, den: 2 }, of: "members" },
				],
			}),
		).toEqual({ present: false, members: true });
		expect(
			populationsOf({
				conditions: [{ kind: "count", min: 1 }],
				quorum: { min: 3 },
			}),
		).toEqual({ present: true, members: false });
		expect(
			populationsOf({
				conditions: [share],
				quorum: { fraction: { num: 1, den: 2 } },
			}),
		).toEqual({ present: true, members: true });
		expect(
			populationsOf({ conditions: [share], quorum: { meeting: true } }),
		).toEqual({ present: true, members: false });
		expect(isWeighted({ conditions: [share] })).toBe(false);
		expect(isWeighted({ conditions: [share], quorum: { meeting: true } })).toBe(
			false,
		);
		expect(
			isWeighted({
				conditions: [share],
				quorum: { fraction: { num: 1, den: 2 }, weighted: true },
			}),
		).toBe(true);
		expect(isWeighted({ conditions: [{ ...share, weighted: true }] })).toBe(
			true,
		);
	});
});

describe("a decision sheet", () => {
	it("leaves out the number and the proposers it does not have", () => {
		const html = sheetPage(
			{ state: { proposers: [] }, proposers: [] },
			"One\nline\n\n\n\nTwo",
		);
		expect(html).not.toContain("<strong>");
		expect(html).not.toContain("proposed_by");
		expect(html).toContain("<p>One<br>line</p><p>Two</p>");
	});
});

describe("the head of a decision sheet", () => {
	it("says why a vote was decided that way, below the status", () => {
		const html = sheetHead({
			id: "M-1",
			state: {
				status: "declined",
				rationale: "Two thirds <were> needed.",
				proposers: [],
			},
			proposers: [],
		});
		expect(html).toMatch(/M-1.*status_declined.*<p>.*rationale/);
	});
});

describe("the order of places", () => {
	const place = (
		startsAt: string,
		protocolId: string | null,
		position: number,
	) => ({ startsAt, protocolId, position }) as never;

	it("is by start, then protocol, then place", () => {
		const sorted = [
			place("2026-02-01", "a", 0),
			place("2026-01-01", "b", 1),
			place("2026-01-01", "b", 0),
			place("2026-01-01", "a", 0),
		].sort(comparePlaces);
		expect(sorted).toEqual([
			place("2026-01-01", "a", 0),
			place("2026-01-01", "b", 0),
			place("2026-01-01", "b", 1),
			place("2026-02-01", "a", 0),
		]);
		expect(comparePlaces(sorted[0]!, sorted[3]!)).toBe(-1);
		// A decision outside of a protocol comes before the protocols of the same moment.
		const outside = place("2026-01-01", null, 0);
		expect(comparePlaces(outside, sorted[0]!)).toBe(-1);
		expect(comparePlaces(sorted[0]!, outside)).toBe(1);
	});
});

describe("the plugin's declarations", () => {
	it("leave numbering to the server", async () => {
		const identity = syntaxContributions(manifest).find(
			(entry) => entry.identity,
		)!;
		await expect(
			identity.identity!.assign({} as never),
		).resolves.toBeUndefined();
	});

	it("index what the projection looks up", () => {
		const tables = Object.values(schema).flatMap((table) => {
			try {
				return [getTableConfig(table as never)];
			} catch {
				return [];
			}
		});
		expect(tables.flatMap((table) => table.indexes).length).toBeGreaterThan(0);
	});
});

describe("a reference to a motion", () => {
	it("is a link to the motion's page; what is no motion's ID stays as written", () => {
		const { identity } = syntaxContributions(manifest).find(
			({ lang }) => lang === "motion",
		)!;
		const context = { locale: "en", timeZone: "UTC" };
		expect(identity!.resolve!("M-4", context)).toEqual(
			referenceLink("M-4", "/x/builtin/motions/M-4"),
		);
		expect(identity!.resolve!("M-", context)).toBeUndefined();
	});
});
