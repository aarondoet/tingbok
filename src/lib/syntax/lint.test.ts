/*
 * The lint engine: each detected core rule reports its ID, its catalogue
 * level, and runs at its catalogue scope (block rules once per agenda block, document rules once on
 * the combined tree). Both tree kinds give the same diagnostics, in a stable order.
 */
import type { SyntaxContribution } from "@tingbok/plugin-sdk";
import * as fc from "fast-check";
import type { Root } from "mdast";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { Temporal } from "#lib/time/temporal.ts";
import { combine } from "./combine.ts";
import {
	DETECTED_CORE_RULES,
	type LintContext,
	type LintOptions,
	lintCombined,
	lintRoot,
	type SameDate,
} from "./lint.ts";
import type { AttachmentEntry } from "./images.ts";
import { parse, parseBlocks } from "./parse.ts";
import { applySuppressions, buildRuleIndex } from "./suppression-pass.ts";
import { createSyntaxRegistry, type Registration } from "./registry.ts";
import { CORE_RULES, coreRule } from "./rules.ts";

const task = {
	lang: "task",
	bare: "yaml",
	body: "markdown",
	schema: v.object({ title: v.string() }),
} satisfies SyntaxContribution;

const note = {
	lang: "note",
	bare: "yaml",
	body: "none",
	schema: v.looseObject({}),
} satisfies SyntaxContribution;

const raw = {
	lang: "raw",
	bare: "text",
	body: "text",
	schema: v.object({}),
	lintBody: () => {
		throw new Error("boom");
	},
} satisfies SyntaxContribution;

const registrations: Registration[] = [
	{ pluginId: "core", contribution: task },
	{ pluginId: "core", contribution: note },
	{ pluginId: "core", contribution: raw },
];

const registry = createSyntaxRegistry(registrations);

const context: LintContext = {
	locale: "en",
	timeZone: "UTC",
	directory: [],
	attendees: [],
	earlierOccurrences: [],
	attachments: [],
};

const options: LintOptions = { registry, context };

/** Lints a text through the full parse. */
function lintWhole(text: string, extra: Partial<LintOptions> = {}) {
	return lintRoot(
		parse(text, (extra.registry ?? registry).parseOptions) as Root,
		text,
		{
			...options,
			...extra,
		},
	);
}

/** Lints a text through the split path: block by block, then combined. */
function lintSplit(text: string, extra: Partial<LintOptions> = {}) {
	return lintCombined(
		combine(parseBlocks(text, (extra.registry ?? registry).parseOptions)),
		{
			...options,
			...extra,
		},
	);
}

/** The paths the engine must agree on. */
const PATHS = [
	["full parse", lintWhole],
	["split parse", lintSplit],
] as const;

/** Two agenda blocks, each holding `block`. */
const TWO = (block: string) => `## One\n\n${block}\n\n## Two\n\n${block}\n`;

/** The 1-based line of the nth (1-based) line that equals `line`. */
function lineOf(text: string, line: string, nth = 1): number {
	const index = text
		.split("\n")
		.reduce<number[]>(
			(found, current, at) => (current === line ? [...found, at + 1] : found),
			[],
		);
	return index[nth - 1] as number;
}

/** A registry with the `motion` block and the data its rules read. */
function motionOptions(): Partial<LintOptions> {
	const motion = {
		lang: "motion",
		bare: "markdown",
		body: "markdown",
		schema: v.looseObject({}),
	} satisfies SyntaxContribution;
	return {
		registry: createSyntaxRegistry([
			...registrations,
			{ pluginId: "builtin:motions", contribution: motion },
		]),
		context: {
			...context,
			data: {
				"builtin:motions": {
					categories: [
						{
							key: "count",
							majorityPlaceholder: true,
							present: true,
							members: false,
						},
					],
					type: { majorityPlaceholder: true, proposerGroup: false },
					available: { present: false, members: false },
					people: [
						{ handle: "anna", name: "Anna", kind: "member" },
						{ handle: "gus", name: "Gus", kind: "guest" },
					],
					inheritedCategories: {},
				},
			},
		},
	};
}

/** Two agenda blocks with one motion each, under an attendee list of `anna` and `gus`. */
const MOTIONS = (front: string) =>
	`---\ndate: 2026-01-01\nattendees: [anna, gus]\n---\n\n${TWO(`\`\`\`motion\n---\n${front}\n---\n\`\`\``)}`;

/** A registry with an owner of task lines, and what its rules read. */
function todoOptions(): Partial<LintOptions> {
	const todo = {
		lang: "todo",
		bare: "markdown",
		body: "markdown",
		schema: v.object({
			id: v.optional(v.string()),
			status: v.optional(v.string()),
			assignees: v.optional(v.array(v.string())),
			remind: v.optional(v.string()),
		}),
		identity: {
			namespace: "Z",
			taskLines: true,
			assign: async () => undefined,
		},
	} satisfies SyntaxContribution;
	return {
		registry: createSyntaxRegistry([
			...registrations,
			{ pluginId: "test:todos", contribution: todo },
		]),
		context: {
			...context,
			earlierOccurrences: [
				{
					id: "Z-1",
					protocolId: "earlier",
					status: "resolved",
					body: "Order new chairs for the office",
				},
			],
			knownNamespaces: ["Z"],
			now: Temporal.Instant.from("2026-12-09T10:00:00Z"),
		},
	};
}

/**
 * Each detected rule, with a text that triggers it once per agenda block (or once in total for a
 * document rule) and the number of diagnostics that the catalogue scope predicts.
 */
const FIXTURES: readonly {
	ruleId: string;
	text: string;
	expected: number;
	extra?: Partial<LintOptions>;
}[] = [
	{
		ruleId: "core/schema-invalid",
		text: TWO("```task\n---\n---\n```"),
		expected: 2,
	},
	{
		ruleId: "core/unresolved-mention",
		text: TWO("Ask @nobody.\n"),
		expected: 2,
	},
	{
		ruleId: "core/archived-reference",
		text: TWO("Ask @anna.\n"),
		expected: 2,
		extra: {
			context: {
				...context,
				directory: [{ name: "anna", archived: true }],
			},
		},
	},
	{
		ruleId: "core/body-not-allowed",
		text: TWO("```note\n---\nk: 1\n---\nhello\n```"),
		expected: 2,
	},
	{ ruleId: "core/lint-crashed", text: TWO("```raw\nx\n```"), expected: 2 },
	{
		ruleId: "core/unknown-block",
		text: TWO("```mystery\nx\n```"),
		expected: 2,
	},
	{
		ruleId: "core/nesting",
		text: TWO(
			"````task\n---\ntitle: a\n---\n```task\n---\ntitle: b\n---\n```\n````",
		),
		expected: 2,
	},
	{ ruleId: "core/image-alt", text: TWO("![](pic.png)"), expected: 2 },
	{
		ruleId: "core/external-image",
		text: TWO("![x](https://example.org/a.png)"),
		expected: 2,
	},
	{
		ruleId: "core/image-attachment",
		text: TWO("![x](missing.png)"),
		expected: 2,
	},
	{
		ruleId: "core/image-alt",
		text: TWO('<img src="image.jpg" alt=" ">'),
		expected: 2,
	},
	{
		ruleId: "core/image-alt",
		text: TWO("![][pic]\n\n[pic]: image.jpg"),
		expected: 2,
	},
	{
		ruleId: "core/unknown-flag",
		text: "## One\n\n- [ ] Item {#A-1 wibble}\n\n## Two\n\n- [ ] Item {#A-2 wibble}\n",
		expected: 2,
	},
	{
		ruleId: "core/internal-title",
		text: '## One\n\n- [ ] Item {#A-1 internal}\n\n## Two\n\n- [ ] Item {#A-2 internal title="Public"}\n',
		expected: 1,
	},
	{
		ruleId: "core/redundant-internal",
		text: '## One {internal title="Part"}\n\n- Item {internal}\n\n## Two\n\n- Item\n',
		expected: 1,
	},
	{
		ruleId: "core/unknown-status",
		text: "## One\n\n- [~] Item\n\n## Two\n\n- [~] Item\n",
		expected: 2,
	},
	{
		ruleId: "core/malformed-attributes",
		text: "## One\n\n- [ ] Item {#A-1 !}\n\n## Two\n\n- [ ] Item {#A-2 !}\n",
		expected: 2,
	},
	{
		ruleId: "core/duplicate-id",
		text: "## One\n\n- [ ] Item {#A-1}\n\n## Two\n\n- [ ] Item {#A-1}\n",
		expected: 1,
	},
	{
		ruleId: "core/date-missing",
		text: TWO("text"),
		expected: 1,
	},
	{
		ruleId: "core/date-ambiguous",
		text: "---\ndate: 2027-01-05 18:00\n---\n\n## One\n\ntext\n",
		expected: 1,
		extra: {
			context: {
				...context,
				sameDate: [{ protocolId: "p-2", date: "2027-01-05 18:00" }],
			},
		},
	},
	{
		ruleId: "core/unknown-key",
		text: "---\ndate: 2026-01-01\nfoo: 1\n---\n\n## One\n\ntext\n",
		expected: 1,
		extra: { meetingType: { short: "meet", fields: [] } },
	},
	{
		ruleId: "core/assignees-without-people",
		text: TWO("- [ ] x {assignees=anna}"),
		expected: 2,
		extra: {
			...todoOptions(),
			context: { ...context, directory: undefined },
		},
	},
	{
		ruleId: "core/reminder-relative",
		text: TWO("- [ ] x {remind=+1d}"),
		expected: 2,
		extra: todoOptions(),
	},
	{
		ruleId: "core/reminder-in-past",
		text: TWO("- [ ] x {remind=2020-01-01}"),
		expected: 2,
		extra: todoOptions(),
	},
	{
		ruleId: "core/unknown-id",
		text: "## One\n\n- [ ] x {#Z-9}\n",
		expected: 1,
		extra: todoOptions(),
	},
	...(
		[
			["core/vote-unknown-name", "votes: {for: [ben]}"],
			["core/guest-vote", "votes: {for: [gus]}"],
			["core/majority-placeholder-not-allowed", "votes: M/0/0"],
			["core/majority-not-evaluable", "votes: M/0/0\ncategory: count"],
			["core/unknown-category", "category: nothing"],
			["core/unknown-proposer", "proposers: [ben]"],
		] as const
	).map(([ruleId, front]) => ({
		ruleId: ruleId as string,
		text: MOTIONS(front),
		expected: 2,
		extra: motionOptions(),
	})),
	{
		ruleId: "core/proposer-absent",
		text: `---\ndate: 2026-01-01\nattendees: [gus]\n---\n\n${TWO("```motion\n---\nproposers: [anna]\n---\n```")}`,
		expected: 2,
		extra: motionOptions(),
	},
	{
		ruleId: "core/status-reopened",
		text: "## One\n\n- [ ] x {#Z-1}\n",
		expected: 1,
		extra: todoOptions(),
	},
	{
		ruleId: "core/id-body-changed",
		text: "## One\n\n- [-] Book a meeting room today {#Z-1}\n",
		expected: 1,
		extra: todoOptions(),
	},
];

describe("detected core rules", () => {
	it.each(FIXTURES)(
		"$ruleId reports its catalogue level, once per block or once per document",
		({ ruleId, text, expected, extra }) => {
			const rule = coreRule(ruleId);
			expect(rule).toBeDefined();
			for (const [, lint] of PATHS) {
				const found = lint(text, extra).filter((d) => d.ruleId === ruleId);
				expect(found).toHaveLength(expected);
				for (const diagnostic of found) {
					expect(diagnostic.level).toBe(rule?.level);
					expect(diagnostic.message.key).toBe(rule?.message);
				}
			}
		},
	);

	it("lists exactly the rules of the catalogue", () => {
		const catalogue = new Set(CORE_RULES.map((rule) => rule.id));
		for (const id of DETECTED_CORE_RULES) {
			expect(catalogue.has(id)).toBe(true);
		}
		expect(new Set(FIXTURES.map((fixture) => fixture.ruleId))).toEqual(
			new Set(DETECTED_CORE_RULES),
		);
	});
});

describe("mentions and the directory", () => {
	it("leaves a mention of an active handle alone, whatever its case", () => {
		const found = lintWhole("## One\n\nAsk @Anna.\n", {
			context: { ...context, directory: [{ name: "anna" }] },
		});
		expect(found.filter((d) => d.ruleId.endsWith("-mention"))).toEqual([]);
		expect(found.filter((d) => d.ruleId === "core/archived-reference")).toEqual(
			[],
		);
	});
});

describe("catalogue-only core rules", () => {
	it.each(CORE_RULES.filter((rule) => !DETECTED_CORE_RULES.includes(rule.id)))(
		"$id is in the catalogue with its level and scope and waits for its task",
		(rule) => {
			expect(coreRule(rule.id)).toBe(rule);
			expect(["info", "warn", "error", "critical"]).toContain(rule.level);
			expect(["block", "document"]).toContain(rule.scope);
		},
	);
});

describe("block and document scope", () => {
	it("reports the date of block 0 alone, however many blocks there are", () => {
		const found = lintWhole(TWO("text")).filter(
			(d) => d.ruleId === "core/date-missing",
		);
		expect(found).toHaveLength(1);
		expect(found[0]?.anchor.startLine).toBe(1);
	});

	it("anchors a block diagnostic in the second block at its absolute line", () => {
		const text = "## One\n\n- [ ] Item\n\n## Two\n\n- [~] Item\n";
		const line = lineOf(text, "- [~] Item");
		for (const [, lint] of PATHS) {
			const found = lint(text).filter(
				(d) => d.ruleId === "core/unknown-status",
			);
			expect(found).toHaveLength(1);
			expect(found[0]?.anchor.startLine).toBe(line);
			expect(found[0]?.anchor.endLine).toBe(line);
			const start = found[0]?.anchor.offsets.start as number;
			expect(text.slice(start, start + 6)).toBe("- [~] ");
		}
	});

	it("keeps the duplicate-id diagnostic on the second occurrence", () => {
		const text = "## One\n\n- [ ] Item {#A-1}\n\n## Two\n\n- [ ] Item {#A-1}\n";
		for (const [, lint] of PATHS) {
			const found = lint(text).filter((d) => d.ruleId === "core/duplicate-id");
			expect(found).toHaveLength(1);
			expect(found[0]?.anchor.startLine).toBe(
				lineOf(text, "- [ ] Item {#A-1}", 2),
			);
		}
	});
});

describe("ordering and equivalence", () => {
	it("sorts diagnostics by position, then rule ID, then message key", () => {
		const text = TWO("![](a.png)\n\n```mystery\nx\n```");
		const found = lintWhole(text);
		const keys = found.map((d) => [
			d.anchor.offsets.start,
			d.ruleId,
			d.message.key,
		]);
		const sorted = [...keys].sort((a, b) => {
			const [startA, ruleA, keyA] = a;
			const [startB, ruleB, keyB] = b;
			if (startA !== startB) return (startA as number) - (startB as number);
			if (ruleA !== ruleB) return ruleA! < ruleB! ? -1 : 1;
			return keyA! < keyB! ? -1 : keyA === keyB ? 0 : 1;
		});
		expect(keys).toEqual(sorted);
	});

	it("gives the same diagnostics for the full parse and the split parse of the same text", async () => {
		const lines = [
			"## Heading",
			"",
			"```task",
			"---",
			"---",
			"```",
			"```mystery",
			"x",
			"```",
			"![](a.png)",
			"- [ ] Item {#A-1 wibble}",
			"- [~] Item",
			"- [ ] Item {#A-1}",
			"- [ ] Item {#A-2 !}",
			"```raw",
			"y",
			"```",
			"text",
		];
		await fc.assert(
			fc.property(
				fc.array(fc.constantFrom(...lines), { maxLength: 14 }),
				(picked) => {
					const text = picked.join("\n");
					expect(lintSplit(text)).toEqual(lintWhole(text));
				},
			),
			{ numRuns: 150 },
		);
	});

	it("gives the same result when linted twice", () => {
		const text = TWO("```mystery\nx\n```");
		expect(lintWhole(text)).toEqual(lintWhole(text));
	});
});

describe("suppression stage", () => {
	it("is the identity when the text holds no suppression", () => {
		const text = TWO("```mystery\nx\n```");
		const found = lintWhole(text);
		const document = parse(text, registry.parseOptions) as Root;
		expect(
			applySuppressions(found, { document, text, rules: buildRuleIndex([]) }),
		).toBe(found);
	});
});

describe("internal parts", () => {
	const ruleIds = (text: string) => lintWhole(text).map((d) => d.ruleId);

	it("reports a title attribute that is too long or spans lines as schema-invalid", () => {
		const long = "x".repeat(201);
		expect(ruleIds(`## One {internal title="${long}"}\n`)).toContain(
			"core/schema-invalid",
		);
		expect(ruleIds('- Item {internal title="fine"}\n')).not.toContain(
			"core/schema-invalid",
		);
	});

	it("reports an unknown flag on a heading, as it does on a list item", () => {
		const found = lintWhole("## One {wibble}\n");
		expect(found.map((d) => d.ruleId)).toContain("core/unknown-flag");
	});

	it("reports the malformed block of a heading", () => {
		const found = lintWhole("## One {#X-1 bad=}\n");
		expect(found.map((d) => d.ruleId)).toContain("core/malformed-attributes");
	});

	it("reports an internal fence without a public title, and a nested one too", () => {
		expect(ruleIds("```internal\nsecret\n```\n")).toContain(
			"core/internal-title",
		);
		expect(ruleIds("- item\n\n  ```internal\n  secret\n  ```\n")).toContain(
			"core/internal-title",
		);
	});

	it("reports no internal title for a heading scope, whose text is its title", () => {
		expect(ruleIds("## One {internal}\n\n- secret\n")).not.toContain(
			"core/internal-title",
		);
	});

	it("reports a redundant marker in the combined tree, on the split path too", () => {
		const text = '## A {internal title="x"}\n\n- b {internal title="y"}\n';
		const whole = lintWhole(text).filter(
			(d) => d.ruleId === "core/redundant-internal",
		);
		const split = lintSplit(text).filter(
			(d) => d.ruleId === "core/redundant-internal",
		);
		expect(whole).toHaveLength(1);
		expect(split).toEqual(whole);
	});
});

describe("front matter, blocks and attributes", () => {
	const ruleIds = (text: string, extra: Partial<LintOptions> = {}) =>
		lintWhole(text, extra).map((d) => d.ruleId);
	const meeting = { short: "meet", fields: [] };

	it("reports a block whose front matter cannot be read as schema-invalid", () => {
		expect(
			lintWhole(TWO("```task\n---\ntitle: [\n---\n```")).filter(
				(d) => d.ruleId === "core/schema-invalid",
			),
		).toHaveLength(2);
	});

	it("reports an unreadable protocol front matter once, without a date check", () => {
		const ids = ruleIds("---\ntitle: [\n---\n\n## One\n\ntext\n", {
			meetingType: meeting,
		});
		expect(ids).toContain("core/schema-invalid");
		expect(ids).not.toContain("core/date-missing");
		expect(ids).not.toContain("core/unknown-key");
	});

	it("treats an empty date as missing", () => {
		expect(ruleIds("---\ndate:\n---\n\n## One\n\ntext\n")).toContain(
			"core/date-missing",
		);
	});

	it("checks the protocol front matter against the type's keys and the plugin claims", () => {
		const text = "---\ndate: 2026-01-01\nfoo: 1\n---\n\n## One\n\ntext\n";
		const claimed = ruleIds(text, {
			meetingType: meeting,
			claims: [{ pluginId: "acme:x", keys: { foo: v.string() } }],
		});
		expect(claimed).toContain("core/schema-invalid");
		expect(claimed).not.toContain("core/unknown-key");
		const unclaimed = ruleIds(text, { meetingType: meeting });
		expect(unclaimed).toContain("core/unknown-key");
		expect(unclaimed).not.toContain("core/schema-invalid");
	});

	it("checks the protocol front matter against a schema it is given, without compiling the type", () => {
		const schema = v.object({ date: v.string(), room: v.string() });
		const text = "---\ndate: 2026-01-01\n---\n\n## One\n\ntext\n";
		const given = ruleIds(text, { schema });
		expect(given).toContain("core/schema-invalid");
		// The keys are checked only with the type, which is not given here.
		expect(given).not.toContain("core/unknown-key");
		expect(ruleIds(text, {})).not.toContain("core/schema-invalid");
	});

	it("does not check the protocol front matter's keys without a meeting type", () => {
		expect(
			ruleIds("---\ndate: 2026-01-01\nfoo: 1\n---\n\n## One\n"),
		).not.toContain("core/unknown-key");
	});

	it("takes a body-less none block as valid and a block with a body as an error", () => {
		expect(ruleIds("```note\n---\nk: 1\n---\n```\n")).not.toContain(
			"core/body-not-allowed",
		);
		expect(ruleIds("```note\n---\nk: 1\n---\nhello\n```\n")).toContain(
			"core/body-not-allowed",
		);
	});

	it("ignores a fence without an info string and an image with alternative text", () => {
		const ids = ruleIds("```\nx\n```\n\n![Alt text](pic.png)\n");
		expect(ids).not.toContain("core/unknown-block");
		expect(ids).not.toContain("core/image-alt");
	});

	it("reports a duplicate block ID in the front matter", () => {
		const text =
			"## One\n\n```task\n---\nid: M-1\ntitle: a\n---\n```\n\n## Two\n\n```task\n---\nid: M-1\ntitle: b\n---\n```\n";
		expect(
			lintWhole(text).filter((d) => d.ruleId === "core/duplicate-id"),
		).toHaveLength(1);
	});

	it("orders diagnostics of one line by rule ID, and keeps the order of equal ones", () => {
		// All three are reported at the front matter: the missing date (also a schema error, since the
		// core schema requires it) and the unclaimed key foo.
		const found = lintWhole("---\nfoo: 1\n---\n\n## One\n", {
			meetingType: { short: "meet", fields: [] },
		});
		expect(found.map((d) => d.ruleId)).toEqual([
			"core/date-missing",
			"core/schema-invalid",
			"core/unknown-key",
		]);
		const flags = lintWhole("- [ ] Item {#A-1 wibble zing}\n").filter(
			(d) => d.ruleId === "core/unknown-flag",
		);
		expect(flags.map((d) => d.message.inputs.flag)).toEqual(["wibble", "zing"]);
	});

	it("reports an unknown flag and keeps the known one", () => {
		const found = lintWhole("- [ ] Item {#A-1 internal wibble}\n").filter(
			(d) => d.ruleId === "core/unknown-flag",
		);
		expect(found).toHaveLength(1);
		expect(found[0]?.message.inputs).toEqual({ flag: "wibble" });
	});
});

describe("empty context data", () => {
	it("reports nothing from data that no task has supplied", () => {
		const text = "---\ndate: 2026-01-01\n---\n\n## One\n\n- [ ] Item {#A-1}\n";
		const ids = lintWhole(text).map((d) => d.ruleId);
		expect(ids).not.toContain("core/unknown-id");
		expect(ids).not.toContain("core/unresolved-mention");
	});

	it("reports a mention while no plugin knows any people", () => {
		const ids = lintWhole("## One\n\nAsk @anna.\n", {
			context: { ...context, directory: undefined },
		}).map((d) => d.ruleId);
		expect(ids).toContain("core/unresolved-mention");
	});
});

describe("images and attachments", () => {
	const attachments: AttachmentEntry[] = [
		{ name: "image.jpg", access: "public", mime: "image/jpeg" },
		{ name: "secret.png", access: "internal", mime: "image/png" },
	];
	const IMAGE_RULES = [
		"core/external-image",
		"core/image-attachment",
		"core/image-alt",
	];
	const withAttachments: Partial<LintOptions> = {
		context: { ...context, attachments },
	};

	for (const [name, lint] of PATHS) {
		it(`${name}: an attachment of the protocol is a usable image`, () => {
			const text = "## One\n\n![a](image.jpg)\n\n## Two\n\n![b](./Image.JPG)\n";
			const image = lint(text, withAttachments).filter((d) =>
				IMAGE_RULES.includes(d.ruleId),
			);
			expect(image).toEqual([]);
		});

		it(`${name}: an internal attachment is reported in public text only`, () => {
			const text =
				"## One\n\n![a](secret.png)\n\n## Private {internal}\n\n![b](secret.png)\n";
			const found = lint(text, withAttachments).filter(
				(d) => d.ruleId === "core/image-attachment",
			);
			expect(found).toHaveLength(1);
			expect(found[0]?.anchor.startLine).toBe(3);
		});

		it(`${name}: an external image is reported at its line`, () => {
			const text = "## One\n\n![a](https://example.org/a.png)\n";
			const found = lint(text, withAttachments).filter((d) =>
				IMAGE_RULES.includes(d.ruleId),
			);
			expect(found.map((d) => d.ruleId)).toEqual(["core/external-image"]);
			expect(found[0]?.anchor.startLine).toBe(3);
			expect(found[0]?.level).toBe("critical");
		});

		it(`${name}: a raw HTML image needs alternative text`, () => {
			const alt = lint(
				'## One\n\n<img src="image.jpg" alt="A">\n',
				withAttachments,
			).filter((d) => d.ruleId === "core/image-alt");
			expect(alt).toEqual([]);
			const bare = lint(
				'## One\n\n<img src="image.jpg" alt="">\n',
				withAttachments,
			).filter((d) => d.ruleId === "core/image-alt");
			expect(bare).toHaveLength(1);
		});

		it(`${name}: whitespace is no alternative text`, () => {
			const found = lint("## One\n\n![ ](image.jpg)\n", withAttachments).filter(
				(d) => d.ruleId === "core/image-alt",
			);
			expect(found).toHaveLength(1);
		});
	}
});

describe("the date-ambiguity rule", () => {
	const SHARED = "---\ndate: 2027-01-05 18:00\n---\n\n## One\n\ntext\n";
	const withSameDate = (sameDate: SameDate[]) => ({
		context: { ...context, sameDate },
	});
	for (const [name, lint] of PATHS) {
		const ambiguous = (text: string, sameDate: SameDate[]) =>
			lint(text, withSameDate(sameDate)).filter(
				(d) => d.ruleId === "core/date-ambiguous",
			);

		it(`${name}: flags a date that another protocol of the type shares`, () => {
			const found = ambiguous(SHARED, [
				{ protocolId: "p-2", date: "2027-01-05 18:00" },
			]);
			expect(found).toHaveLength(1);
			expect(found[0]?.level).toBe("critical");
		});

		it(`${name}: a date-only protocol shares a day, not a time`, () => {
			const dayOnly = "---\ndate: 2027-01-05\n---\n\n## One\n\ntext\n";
			expect(
				ambiguous(dayOnly, [{ protocolId: "p-2", date: "2027-01-05 18:00" }]),
			).toEqual([]);
			expect(
				ambiguous(dayOnly, [{ protocolId: "p-2", date: "2027-01-05" }]),
			).toHaveLength(1);
		});

		it(`${name}: a date that is not text is not compared`, () => {
			const numeric = "---\ndate: 20270105\n---\n\n## One\n\ntext\n";
			expect(
				ambiguous(numeric, [{ protocolId: "p-2", date: "20270105" }]),
			).toEqual([]);
		});

		it(`${name}: another date, or no other protocol, is not ambiguous`, () => {
			expect(
				lint(SHARED).filter((d) => d.ruleId === "core/date-ambiguous"),
			).toEqual([]);
			expect(
				ambiguous(SHARED, [{ protocolId: "p-2", date: "2027-01-06 18:00" }]),
			).toEqual([]);
		});
	}
});
