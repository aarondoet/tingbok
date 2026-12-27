/*
 * The core quick fixes: golden tests of the exact text each fix writes, through the host's apply path
 * (lint, provider, one structured edit). Each applied fix removes the diagnostic it was offered for.
 * Diagnostics that the lint does not emit yet (the reminder, the mention, the block fields) are given
 * by hand, with the inputs their owning rule will report.
 */
import * as Y from "@y/y";
import type { Diagnostic, QuickFix } from "@tingbok/plugin-sdk";
import { Temporal } from "#lib/time/temporal.ts";
import * as fc from "fast-check";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import type { Root } from "mdast";
import { absoluteReminder, resolveDateValue } from "./core-fixes.ts";
import type { MeetingTypeDefinition } from "./frontmatter.ts";
import { lintRoot, type LintContext } from "./lint.ts";
import { parse } from "./parse.ts";
import {
	applyQuickFix,
	providerFor,
	quickFixContextOf,
	quickFixesOf,
	type QuickFixSnapshot,
} from "./quickfix.ts";
import { createSyntaxRegistry, type Registration } from "./registry.ts";
import { serialize } from "./serialize.ts";
import { vocabularyOf } from "./vocabulary.ts";

const registrations: Registration[] = [
	{
		pluginId: "test:todos",
		contribution: {
			lang: "todo",
			bare: "yaml",
			body: "markdown",
			schema: v.object({
				title: v.optional(v.string()),
				remind: v.optional(v.string()),
			}),
			identity: {
				namespace: "T",
				taskLines: true,
				assign: async () => undefined,
			},
		},
	},
	{
		pluginId: "test:motions",
		contribution: {
			lang: "motion",
			bare: "yaml",
			body: "markdown",
			schema: v.object({
				title: v.optional(v.string()),
				category: v.optional(v.string()),
				proposer: v.optional(v.string()),
			}),
		},
	},
	{
		pluginId: "test:notes",
		contribution: {
			lang: "note",
			bare: "yaml",
			body: "none",
			schema: v.looseObject({}),
		},
	},
	{
		pluginId: "test:events",
		contribution: {
			lang: "event",
			bare: "yaml",
			body: "none",
			schema: v.object({
				day: v.optional(
					v.union([
						v.instance(Temporal.PlainDate),
						v.instance(Temporal.PlainDateTime),
					]),
				),
			}),
		},
	},
];

const registry = createSyntaxRegistry(registrations);

const meetingType: MeetingTypeDefinition = {
	short: "board",
	fields: [],
} as unknown as MeetingTypeDefinition;

/** The lint context of the tests: no directory, no attendees. */
function lintContext(overrides: Partial<LintContext> = {}): LintContext {
	return {
		locale: "en",
		timeZone: "Europe/Berlin",
		directory: [],
		attendees: [],
		earlierOccurrences: [],
		attachments: [],
		...overrides,
	};
}

/** The quick-fix context of a protocol at an instant, with the vocabulary of the test registry. */
function fixContext(
	options: {
		now?: string;
		draftedAt?: string;
		lint?: Partial<LintContext>;
	} = {},
) {
	const lint = lintContext(options.lint);
	return quickFixContextOf({
		rules: {
			protocol: {
				id: "p-1",
				date: Temporal.PlainDate.from("2026-12-09"),
				status: "draft",
			},
			type: { id: "board", shortName: "Board" },
			settings: {},
		},
		locale: lint.locale,
		timeZone: lint.timeZone,
		now: () => Temporal.Instant.from(options.now ?? "2026-12-09T10:00:00Z"),
		draftedAt:
			options.draftedAt === undefined
				? undefined
				: Temporal.Instant.from(options.draftedAt),
		lint,
		vocabulary: vocabularyOf({
			registry,
			meetingType,
			data: lint.data,
		}),
	});
}

/** What the plugin of the `motion` block gives the lint, with these categories. */
function withCategories(keys: string[]) {
	const categories = keys.map((key) => ({
		key,
		majorityPlaceholder: false,
		present: false,
		members: false,
	}));
	const motions = {
		categories,
		type: { majorityPlaceholder: false, proposerGroup: false },
		available: { present: false, members: false },
		inheritedCategories: {},
	};
	return { lint: { data: { "test:motions": motions } } };
}

/** Lints a text with the test registry. */
function lint(
	text: string,
	overrides: Partial<LintContext> = {},
): Diagnostic[] {
	return lintRoot(parse(text, registry.parseOptions) as Root, text, {
		registry,
		context: lintContext(overrides),
		meetingType,
	});
}

/** The diagnostics of one rule. */
function ofRule(
	text: string,
	ruleId: string,
	overrides: Partial<LintContext> = {},
) {
	return lint(text, overrides).filter(
		(diagnostic) => diagnostic.ruleId === ruleId,
	);
}

/**
 * Applies a fix to a text through the host's path, and returns the text after it and the outcome.
 * The fix is looked up by the diagnostic's rule and anchor text, as the menu does.
 */
function apply(
	text: string,
	diagnostic: Diagnostic,
	fixId: string,
	context: ReturnType<typeof fixContext> = fixContext(),
) {
	const doc = new Y.Doc();
	const ytext = doc.get("source");
	ytext.insert(0, text);
	const snapshot: QuickFixSnapshot = {
		ruleId: diagnostic.ruleId,
		anchorText: text.slice(
			diagnostic.anchor.offsets.start,
			diagnostic.anchor.offsets.end,
		),
	};
	const outcome = applyQuickFix({
		ytext,
		origin: "user",
		registry,
		lint: { registry, context: lintContext(), meetingType },
		providerFor: providerFor(registry),
		context,
		snapshot,
		fixId,
	});
	return { text: ytext.toString(), outcome };
}

/**
 * Applies a fix straight to the tree and writes the text, without the host's re-lint. Used for the
 * diagnostics that `lintRoot` does not emit (the mention pass, the reminder and the block fields):
 * the host would not find them again.
 */
function applyDirect(
	text: string,
	diagnostic: Diagnostic,
	fixId: string,
	context: ReturnType<typeof fixContext> = fixContext(),
): string {
	const tree = parse(text, registry.parseOptions);
	const fix = fixesOf(text, diagnostic, context).find(
		(candidate) => candidate.id === fixId,
	);
	if (fix === undefined) {
		throw new Error(`no fix ${fixId}`);
	}
	const changed = (fix.apply(tree as never, context) ?? tree) as Root;
	return serialize(changed, registry, { source: text });
}

/** The fix list the menu shows for a diagnostic. */
function fixesOf(
	text: string,
	diagnostic: Diagnostic,
	context: ReturnType<typeof fixContext> = fixContext(),
): QuickFix[] {
	const provider = providerFor(registry)(diagnostic.ruleId);
	return quickFixesOf(
		provider,
		diagnostic,
		parse(text, registry.parseOptions) as never,
		context,
	);
}

/** The ID of each fix. */
function ids(fixes: readonly QuickFix[]): string[] {
	return fixes.map((fix) => fix.id);
}

/** The diagnostic of a block at its start, by hand: the rules that the lint does not emit yet. */
function byHand(
	text: string,
	startOf: string,
	ruleId: string,
	inputs: Record<string, unknown>,
): Diagnostic {
	const start = text.indexOf(startOf);
	return {
		ruleId,
		level: "warn",
		anchor: {
			startLine: 1,
			endLine: 1,
			offsets: { start, end: start + startOf.length },
		},
		message: { key: "test", inputs },
	} as Diagnostic;
}

describe("core/unknown-flag", () => {
	it("offers the close registered flags and replaces the flag on the line", () => {
		const text = "## One {intrnal}\n";
		const [diagnostic] = ofRule(text, "core/unknown-flag");
		expect(ids(fixesOf(text, diagnostic as Diagnostic))).toEqual([
			"replace:internal",
		]);
		expect(apply(text, diagnostic as Diagnostic, "replace:internal")).toEqual({
			text: "## One {internal}\n",
			outcome: { status: "applied" },
		});
	});

	it("offers nothing for a flag that is not close to a known one", () => {
		const text = "## One {wibble}\n";
		const [diagnostic] = ofRule(text, "core/unknown-flag");
		expect(fixesOf(text, diagnostic as Diagnostic)).toEqual([]);
	});
});

describe("core/unknown-key", () => {
	it("renames a protocol front-matter key and keeps the rest of the text", () => {
		const text =
			"---\ndate: 2026-12-10\ntitel: Board   # kept\n---\n\n## One\n";
		const [diagnostic] = ofRule(text, "core/unknown-key");
		expect(ids(fixesOf(text, diagnostic as Diagnostic))).toEqual([
			"rename:title",
		]);
		expect(apply(text, diagnostic as Diagnostic, "rename:title").text).toBe(
			"---\ndate: 2026-12-10\ntitle: Board   # kept\n---\n\n## One\n",
		);
	});

	it("renames a key of a block's front matter", () => {
		const text = "````todo\n---\ntitel: Walk the dog\n---\n````\n";
		const diagnostic = byHand(text, "````todo", "core/unknown-key", {
			key: "titel",
		});
		expect(ids(fixesOf(text, diagnostic))).toEqual(["rename:title"]);
		expect(applyDirect(text, diagnostic, "rename:title")).toBe(
			"```todo\ntitle: Walk the dog\n```\n",
		);
	});
});

describe("core/unknown-block", () => {
	it("replaces the name of a code block with the close block name", () => {
		const text = "```motoin\n---\ntitle: Budget\n---\n```\n";
		const [diagnostic] = ofRule(text, "core/unknown-block");
		expect(ids(fixesOf(text, diagnostic as Diagnostic))).toEqual([
			"replace:motion",
		]);
		expect(apply(text, diagnostic as Diagnostic, "replace:motion").text).toBe(
			"```motion\n---\ntitle: Budget\n---\n```\n",
		);
	});
});

describe("core/schema-invalid on dates", () => {
	it("resolves a relative protocol date at the click", () => {
		const text = "---\ndate: +1w\n---\n\n## One\n";
		const [diagnostic] = ofRule(text, "core/schema-invalid");
		const context = fixContext({ now: "2026-12-09T10:00:00Z" });
		expect(ids(fixesOf(text, diagnostic as Diagnostic, context))).toEqual([
			"resolve:date",
		]);
		expect(
			apply(text, diagnostic as Diagnostic, "resolve:date", context).text,
		).toBe("---\ndate: 2026-12-16\n---\n\n## One\n");
	});

	it("resolves a day with a time to the date-and-time form", () => {
		const text = "---\ndate: tomorrow 18:00\n---\n\n## One\n";
		const [diagnostic] = ofRule(text, "core/schema-invalid");
		expect(
			apply(text, diagnostic as Diagnostic, "resolve:date", fixContext()).text,
		).toBe("---\ndate: 2026-12-10 18:00\n---\n\n## One\n");
	});

	it("offers nothing for a value that is already absolute and invalid", () => {
		const text = "---\ndate: 2026-02-31\n---\n\n## One\n";
		const [diagnostic] = ofRule(text, "core/schema-invalid");
		expect(fixesOf(text, diagnostic as Diagnostic)).toEqual([]);
	});

	it("resolves a time-of-day value by its day, and a day by its time, for the date fields", () => {
		const ctx = fixContext({ now: "2026-12-09T10:00:00Z" });
		expect(resolveDateValue("fri", "date", ctx)).toBe("2026-12-11");
		expect(resolveDateValue("fri 09:30", "datetime", ctx)).toBe(
			"2026-12-11 09:30",
		);
		expect(resolveDateValue("fri 09:30", "date", ctx)).toBeUndefined();
		expect(resolveDateValue("fri", "datetime", ctx)).toBeUndefined();
		expect(resolveDateValue("nonsense", "either", ctx)).toBeUndefined();
	});
});

describe("core/image-attachment", () => {
	const attachments = [
		{ name: "plan.jpgg", access: "public", mime: "image/jpeg" },
		{ name: "secret.png", access: "internal", mime: "image/png" },
		{ name: "notes.pdf", access: "public", mime: "application/pdf" },
	] as const;

	it("replaces an unknown image name with a close public image attachment", () => {
		const text = "![Plan](plan.jpg)\n";
		const context = fixContext({ lint: { attachments: [...attachments] } });
		const [diagnostic] = ofRule(text, "core/image-attachment", {
			attachments: [...attachments],
		});
		expect(ids(fixesOf(text, diagnostic as Diagnostic, context))).toEqual([
			"replace:plan.jpgg",
		]);
		expect(
			apply(text, diagnostic as Diagnostic, "replace:plan.jpgg", context).text,
		).toBe("![Plan](plan.jpgg)\n");
	});
});

describe("core/nesting: move after the container", () => {
	it("moves a block out of a block after the closing fence of the container", () => {
		const text =
			"````todo\n---\ntitle: Errands\n---\n\n```motion\n---\ntitle: Budget\n---\n```\n````\n";
		const [diagnostic] = ofRule(text, "core/nesting");
		expect(ids(fixesOf(text, diagnostic as Diagnostic))).toEqual([
			"move-after-container",
		]);
		const result = apply(
			text,
			diagnostic as Diagnostic,
			"move-after-container",
		);
		expect(result.outcome).toEqual({ status: "applied" });
		expect(result.text).toBe(
			"```todo\ntitle: Errands\n```\n\n```motion\n---\ntitle: Budget\n---\n```\n",
		);
		expect(lint(result.text).map((d) => d.ruleId)).not.toContain(
			"core/nesting",
		);
	});

	it("moves a nested task line after the whole list, so that no list is split", () => {
		const text = "- [ ] outer\n  - [ ] inner\n";
		const [diagnostic] = ofRule(text, "core/nesting");
		expect(ids(fixesOf(text, diagnostic as Diagnostic))).toEqual([
			"move-after-container",
		]);
		expect(
			apply(text, diagnostic as Diagnostic, "move-after-container").text,
		).toBe("- [ ] outer\n\n- [ ] inner\n");
	});

	it("offers no move when the forbidden part is an agenda item", () => {
		// A task line inside a flagged agenda item is in a heading scope, not an ancestor, so the
		// placement is not decided yet and no fix is offered.
		const text = "## One {internal}\n\n- [ ] item\n";
		const diagnostic = byHand(text, "- [ ] item", "core/nesting", {
			inner: "test:todos/todo",
			outer: "core/internal",
		});
		expect(fixesOf(text, diagnostic)).toEqual([]);
	});
});

describe("core/unknown-status", () => {
	it("offers one fix per registered status and writes the status in place of the checkbox", () => {
		const text = "- [*] item text\n";
		const [diagnostic] = ofRule(text, "core/unknown-status");
		const fixes = fixesOf(text, diagnostic as Diagnostic);
		expect(fixes.map((fix) => fix.id)).toContain("replace:x");
		expect(fixes.length).toBe(registry.statuses.length);
		expect(apply(text, diagnostic as Diagnostic, "replace:x").text).toBe(
			"- [x] item text\n",
		);
	});
});

describe("core/unresolved-mention", () => {
	it("knows nobody to suggest while no plugin provides a directory", () => {
		const context = fixContext({ lint: { directory: undefined } });
		expect(context.directory).toEqual([]);
		expect(context.data).toEqual({});
	});

	it("replaces a mention with the close handle of the directory, archived people left out", () => {
		const text = "Hello @anan and @zed\n";
		const diagnostic = byHand(text, "@anan", "core/unresolved-mention", {
			name: "anan",
		});
		const context = fixContext({
			lint: {
				directory: [{ name: "anna" }, { name: "anan-old", archived: true }],
			},
		});
		expect(ids(fixesOf(text, diagnostic, context))).toEqual(["replace:anna"]);
		expect(applyDirect(text, diagnostic, "replace:anna", context)).toBe(
			"Hello @anna and @zed\n",
		);
	});
});

describe("core/unknown-category and core/unknown-proposer", () => {
	it("replaces a category of a block with a defined one", () => {
		const text =
			"````motion\n---\ntitle: Budget\ncategory: critcal\n---\n````\n";
		const diagnostic = byHand(text, "````motion", "core/unknown-category", {
			field: "category",
			value: "critcal",
		});
		const context = fixContext(withCategories(["critical", "formal"]));
		expect(ids(fixesOf(text, diagnostic, context))).toEqual([
			"replace:critical",
		]);
		expect(applyDirect(text, diagnostic, "replace:critical", context)).toBe(
			"```motion\ntitle: Budget\ncategory: critical\n```\n",
		);
	});

	it("offers the attendees first when a proposer is unknown", () => {
		const text = "````motion\n---\ntitle: Budget\nproposer: Ann\n---\n````\n";
		const diagnostic = byHand(text, "````motion", "core/unknown-proposer", {
			field: "proposer",
			value: "Ann",
		});
		const context = fixContext({
			lint: { attendees: ["Anna Lee"], directory: [{ name: "Anne Other" }] },
		});
		expect(ids(fixesOf(text, diagnostic, context))).toEqual([
			"replace:Anna Lee",
			"replace:Anne Other",
		]);
	});
});

describe("core/vote-unknown-name", () => {
	const text =
		"````motion\n---\ntitle: Budget\nvotes:\n  for: [Ann, Zoe]\n  against: [Zoe]\n---\n````\n";
	const diagnostic = byHand(text, "````motion", "core/vote-unknown-name", {
		field: "votes",
		value: "Zoe",
	});
	const context = () =>
		fixContext({ lint: { attendees: ["Zoe Ray", "Anna Lee"] } });

	it("offers the attendees as replacements", () => {
		expect(ids(fixesOf(text, diagnostic, context()))).toEqual([
			"replace:Zoe Ray",
		]);
	});

	it("replaces the name under every option that lists it", () => {
		const changed = applyDirect(text, diagnostic, "replace:Zoe Ray", context());
		expect(changed.match(/Zoe Ray/g)).toHaveLength(2);
		expect(changed).toContain("Ann");
	});

	it("offers nothing without attendees", () => {
		expect(
			fixesOf(text, diagnostic, fixContext({ lint: { attendees: [] } })),
		).toEqual([]);
	});

	it("leaves a vote written in the compact form alone", () => {
		const compact = "````motion\n---\ntitle: Budget\nvotes: 2/0/1\n---\n````\n";
		const found = byHand(compact, "````motion", "core/vote-unknown-name", {
			field: "votes",
			value: "Zoe",
		});
		expect(applyDirect(compact, found, "replace:Zoe Ray", context())).toContain(
			"votes: 2/0/1",
		);
	});

	it("skips an option without a list", () => {
		const partial =
			"````motion\n---\ntitle: Budget\nvotes:\n  for: [Zoe]\n  abstain: none\n---\n````\n";
		const found = byHand(partial, "````motion", "core/vote-unknown-name", {
			field: "votes",
			value: "Zoe",
		});
		expect(applyDirect(partial, found, "replace:Zoe Ray", context())).toContain(
			"Zoe Ray",
		);
	});
});

describe("core/unknown-proposer on a list", () => {
	const people = {
		categories: [],
		type: { majorityPlaceholder: false, proposerGroup: false },
		available: { present: false, members: false },
		people: [
			{ handle: "anne", name: "Anne Other", kind: "member" as const },
			{ name: "Anna Lee", kind: "member" as const },
			{ name: "Annb Gone", kind: "member" as const, archived: true },
		],
		inheritedCategories: {},
	};
	const context = () =>
		fixContext({ lint: { data: { "test:motions": people } } });
	const list =
		"````motion\n---\ntitle: Budget\nproposers: [Zed, Ann]\n---\n````\n";

	it("replaces only the unknown entry, and offers nobody archived", () => {
		const diagnostic = byHand(list, "````motion", "core/unknown-proposer", {
			field: "proposers",
			value: "Ann",
		});
		const offered = ids(fixesOf(list, diagnostic, context()));
		expect(offered).toContain("replace:anne");
		expect(offered).not.toContain("replace:Annb Gone");
		expect(applyDirect(list, diagnostic, "replace:anne", context())).toContain(
			"Zed",
		);
	});

	it("writes the field when the list does not hold the reported name", () => {
		const diagnostic = byHand(list, "````motion", "core/unknown-proposer", {
			field: "proposers",
			value: "Anna",
		});
		expect(
			applyDirect(list, diagnostic, "replace:Anna Lee", context()),
		).toContain("proposers: Anna Lee");
	});
});

describe("core/reminder-relative", () => {
	it("counts a relative reminder from the draft instant when the protocol has one", () => {
		const text = "````todo\n---\ntitle: Call\nremind: +10h\n---\n````\n";
		const diagnostic = byHand(text, "````todo", "core/reminder-relative", {});
		// 2026-12-09 10:00Z is 11:00 in Berlin; ten hours later is 21:00.
		const context = fixContext({ draftedAt: "2026-12-09T10:00:00Z" });
		expect(applyDirect(text, diagnostic, "absolute", context)).toBe(
			"```todo\ntitle: Call\nremind: 2026-12-09 21:00\n```\n",
		);
	});

	it("writes the explicit time into a task line's attributes", () => {
		const text = "- [ ] Call {remind=+10h assignees=anna}\n";
		const diagnostic = byHand(text, "- [ ]", "core/reminder-relative", {});
		const context = fixContext({ draftedAt: "2026-12-09T10:00:00Z" });
		expect(applyDirect(text, diagnostic, "absolute", context)).toBe(
			'- [ ] Call {remind="2026-12-09 21:00" assignees=anna}\n',
		);
	});

	it("counts from now while the protocol has no draft yet", () => {
		const text = "````todo\n---\ntitle: Call\nremind: +2d\n---\n````\n";
		const diagnostic = byHand(text, "````todo", "core/reminder-relative", {});
		const context = fixContext({ now: "2026-12-09T10:00:00Z" });
		expect(applyDirect(text, diagnostic, "absolute", context)).toBe(
			"```todo\ntitle: Call\nremind: 2026-12-11 11:00\n```\n",
		);
	});

	it("keeps the wall-clock time across the spring change of the clock", () => {
		// 2027-03-27 12:00 in Berlin, the day before the clocks go forward on 2027-03-28.
		const draftedAt = "2027-03-27T11:00:00Z";
		const hours = absoluteReminder("+24h", {
			draftedAt: Temporal.Instant.from(draftedAt),
			timeZone: "Europe/Berlin",
			now: () => Temporal.Instant.from(draftedAt),
		});
		const days = absoluteReminder("+1d", {
			draftedAt: Temporal.Instant.from(draftedAt),
			timeZone: "Europe/Berlin",
			now: () => Temporal.Instant.from(draftedAt),
		});
		const weeks = absoluteReminder("+2w", {
			draftedAt: Temporal.Instant.from(draftedAt),
			timeZone: "Europe/Berlin",
			now: () => Temporal.Instant.from(draftedAt),
		});
		expect(hours).toBe("2027-03-28 13:00");
		expect(days).toBe("2027-03-28 12:00");
		expect(weeks).toBe("2027-04-10 12:00");
		expect(
			absoluteReminder("10h", {
				now: () => Temporal.Instant.from(draftedAt),
				timeZone: "UTC",
			}),
		).toBeUndefined();
	});
});

describe("providerFor", () => {
	it("offers no provider for a rule with no fixes or an unknown rule", () => {
		const provider = providerFor(registry);
		expect(provider("core/image-alt")).toBeUndefined();
		expect(provider("not a rule")).toBeUndefined();
		expect(provider("other:plugin/rule")).toBeUndefined();
	});

	it("uses a plugin rule's own quick fixes", () => {
		const plugin = createSyntaxRegistry([
			{
				pluginId: "acme:style",
				contribution: {
					lintRules: [
						{
							id: "acme:style/phrase",
							level: "warn",
							check: () => [],
							quickFixes: () => [
								{
									id: "one",
									label: { key: "test", inputs: {} },
									apply: () => undefined,
								},
							],
						},
						{ id: "acme:style/plain", level: "warn", check: () => [] },
					],
				},
			},
		]);
		const provider = providerFor(plugin);
		const diagnostic = byHand("text", "text", "acme:style/phrase", {});
		expect(
			ids(
				quickFixesOf(
					provider("acme:style/phrase"),
					diagnostic,
					{} as never,
					{ settings: {} } as never,
				),
			),
		).toEqual(["one"]);
		expect(provider("acme:style/plain")).toBeUndefined();
	});
});

describe("core fixes on the edges of their input", () => {
	/**
	 * The fix of a diagnostic, applied to another text's tree: the tree as it is after the offer, when
	 * the node has changed or gone. Returns the call, so that the test can expect it to throw.
	 */
	function applyToOther(
		text: string,
		diagnostic: Diagnostic,
		other: string,
		context: ReturnType<typeof fixContext> = fixContext(),
	): () => unknown {
		const fixId = ids(fixesOf(text, diagnostic, context))[0] as string;
		const fix = fixesOf(text, diagnostic, context).find(
			(candidate) => candidate.id === fixId,
		) as QuickFix;
		return () =>
			fix.apply(parse(other, registry.parseOptions) as never, context);
	}

	it("throws when the node of the diagnostic is no longer in the tree", () => {
		const text = "## One {intrnal}\n";
		const [diagnostic] = ofRule(text, "core/unknown-flag");
		expect(applyToOther(text, diagnostic as Diagnostic, "")).toThrow(
			"not in the tree",
		);
	});

	it("throws when a resolved protocol date no longer resolves", () => {
		const text = "---\ndate: +1w\n---\n\n## One\n";
		const [diagnostic] = ofRule(text, "core/schema-invalid");
		expect(
			applyToOther(
				text,
				diagnostic as Diagnostic,
				"---\ndate: nonsense\n---\n\n## One\n",
			),
		).toThrow("no longer resolves");
	});

	it("throws when a relative reminder no longer resolves", () => {
		const text = "````todo\n---\ntitle: Call\nremind: +2d\n---\n````\n";
		const diagnostic = byHand(text, "````todo", "core/reminder-relative", {});
		expect(
			applyToOther(
				text,
				diagnostic,
				"````todo\n---\ntitle: Call\nremind: nonsense\n---\n````\n",
				fixContext({ now: "2026-12-09T10:00:00Z" }),
			),
		).toThrow("no longer resolves");
	});

	it("throws when the checkbox of a status is no longer at the start of the line", () => {
		const text = "- [*] item text\n";
		const [diagnostic] = ofRule(text, "core/unknown-status");
		expect(
			applyToOther(text, diagnostic as Diagnostic, "- [x] item text\n"),
		).toThrow("not at the start of the line");
	});

	it("offers a flag fix that leaves the other flags of the line as they are", () => {
		const text = "## One {note intrnal}\n";
		const diagnostic = byHand(text, "## One", "core/unknown-flag", {
			flag: "intrnal",
		});
		expect(applyDirect(text, diagnostic, "replace:internal")).toBe(
			"## One {note internal}\n",
		);
	});

	it("offers no status fix, flag fix, mention fix or image fix for a node of another kind", () => {
		const text = "plain text\n";
		for (const [ruleId, inputs] of [
			["core/unknown-status", { char: "*" }],
			["core/unresolved-mention", { name: "ana" }],
			["core/image-attachment", {}],
		] as const) {
			const diagnostic = byHand(text, "plain text", ruleId, { ...inputs });
			expect(fixesOf(text, diagnostic)).toEqual([]);
		}
	});

	it("offers no key fix for a node that has no front matter", () => {
		const text = "- item\n";
		const diagnostic = byHand(text, "- item", "core/unknown-key", {
			key: "titel",
		});
		expect(fixesOf(text, diagnostic)).toEqual([]);
	});

	it("offers no date fix when the diagnostic names no fields, or only fields that are not dates or not in the text", () => {
		const text = "---\ndate: +1w\n---\n\n## One\n";
		const none = byHand(text, "---", "core/schema-invalid", {});
		const notDates = byHand(text, "---", "core/schema-invalid", {
			fields: ["title", "end"],
		});
		expect(fixesOf(text, none, fixContext())).toEqual([]);
		expect(fixesOf(text, notDates, fixContext())).toEqual([]);
	});

	it("resolves a relative date of a block's field", () => {
		const text = "````event\n---\nday: tomorrow\n---\n````\n";
		const diagnostic = byHand(text, "````event", "core/schema-invalid", {
			fields: ["day"],
		});
		expect(applyDirect(text, diagnostic, "resolve:day")).toBe(
			"```event\nday: 2026-12-10\n```\n",
		);
	});

	it("renames a key that is not the first of a block's front matter", () => {
		const text = "````todo\n---\ntitle: Walk\nremine: 2026-12-10\n---\n````\n";
		const diagnostic = byHand(text, "````todo", "core/unknown-key", {
			key: "remine",
		});
		expect(applyDirect(text, diagnostic, "rename:remind")).toBe(
			"```todo\ntitle: Walk\nremind: 2026-12-10\n```\n",
		);
	});

	it("offers no reminder fix for a block without a reminder, or for a reminder that is not an offset", () => {
		const without = "````todo\n---\ntitle: Call\n---\n````\n";
		const notOffset = "````todo\n---\nremind: nonsense\n---\n````\n";
		expect(
			fixesOf(
				without,
				byHand(without, "````todo", "core/reminder-relative", {}),
			),
		).toEqual([]);
		expect(
			fixesOf(
				notOffset,
				byHand(notOffset, "````todo", "core/reminder-relative", {}),
			),
		).toEqual([]);
	});

	it("offers no field fix when the diagnostic names no field", () => {
		const text = "````motion\n---\ntitle: Budget\n---\n````\n";
		const diagnostic = byHand(text, "````motion", "core/unknown-category", {
			value: "budjet",
		});
		expect(
			fixesOf(text, diagnostic, fixContext(withCategories(["budget"]))),
		).toEqual([]);
	});

	it("moves a block out of an internal block after its closing fence", () => {
		const text = "````internal\n```todo\n---\ntitle: Call\n---\n```\n````\n";
		const diagnostic = byHand(text, "```todo", "core/nesting", {
			inner: "test:todos/todo",
			outer: "core/internal",
		});
		expect(ids(fixesOf(text, diagnostic))).toEqual(["move-after-container"]);
		expect(applyDirect(text, diagnostic, "move-after-container")).toBe(
			"```internal\n```\n\n```todo\n---\ntitle: Call\n---\n```\n",
		);
	});

	it("offers no move for a kind that no ancestor forbids, or that is not known", () => {
		const text = "````todo\n---\ntitle: Call\n---\n````\n";
		const unknown = byHand(text, "````todo", "core/nesting", {
			inner: "unknown/kind",
			outer: "x",
		});
		expect(fixesOf(text, unknown)).toEqual([]);
	});
	it("throws when the node has no forbidding ancestor any more", () => {
		const text =
			"````todo\n---\ntitle: Errands\n---\n\n```motion\n---\ntitle: Budget\n---\n```\n````\n";
		const [diagnostic] = ofRule(text, "core/nesting");
		// The motion starts at the same offset, but after a paragraph at the top level.
		const other = `${"x".repeat(31)}\n\n\`\`\`motion\n---\ntitle: Budget\n---\n\`\`\`\n`;
		expect(applyToOther(text, diagnostic as Diagnostic, other)).toThrow(
			"no place to move to",
		);
	});
});

describe("absoluteReminder units", () => {
	it("counts a relative reminder in minutes and in hours", () => {
		const ctx = {
			now: () => Temporal.Instant.from("2026-12-09T10:00:00Z"),
			timeZone: "Europe/Berlin",
		};
		expect(absoluteReminder("+30m", ctx)).toBe("2026-12-09 11:30");
		expect(absoluteReminder("+2h", ctx)).toBe("2026-12-09 13:00");
	});

	it("moves a task line out of a flagged list item after the whole list", () => {
		const text = "- Note {internal}\n  - [ ] inner\n";
		const diagnostic = byHand(text, "- [ ] inner", "core/nesting", {
			inner: "test:todos/todo",
			outer: "core/internal",
		});
		expect(applyDirect(text, diagnostic, "move-after-container")).toBe(
			"- Note {internal}\n\n- [ ] inner\n",
		);
	});
});

/** Texts that the core rules flag, each with a rule that offers fixes. */
const corpus = [
	"## One {intrnal}\n",
	"---\ndate: +1w\n---\n\n## One\n",
	"---\ndate: tomorrow 18:00\n---\n\n## One\n",
	"````todo\n---\ntitle: Errands\n---\n\n```motion\n---\ntitle: Budget\n---\n```\n````\n",
	"- [ ] outer\n  - [ ] inner\n",
	"- [*] item text\n",
	"````todo\n---\ntitel: Walk the dog\n---\n````\n",
	"````todo\n---\ntitle: Call\nremind: +10h\n---\n````\n",
	"```unknownthing\nbody\n```\n",
	"## One\n\n- [ ] Item {#A-1 internal}\n",
];

describe("every offered core fix, over the corpus", () => {
	it("leaves a parseable text, and an unchanged text when it fails", async () => {
		let applied = 0;
		await fc.assert(
			fc.property(fc.constantFrom(...corpus), (text) => {
				for (const diagnostic of lint(text)) {
					for (const fix of fixesOf(text, diagnostic)) {
						const result = apply(text, diagnostic, fix.id);
						applied += 1;
						expect(["applied", "changed", "failed"]).toContain(
							result.outcome.status,
						);
						if (result.outcome.status === "failed") {
							expect(result.text).toBe(text);
						}
						expect(() => lint(result.text)).not.toThrow();
					}
				}
			}),
			{ numRuns: corpus.length * 4, seed: 20261209 },
		);
		// The property is about the fixes that exist: the corpus must offer a good number of them.
		expect(applied).toBeGreaterThan(20);
	});
});

describe("fix labels", () => {
	it("are message references, with the key and the inputs the reader's locale renders", () => {
		const text = "## One {intrnal}\n";
		const [diagnostic] = ofRule(text, "core/unknown-flag");
		expect(fixesOf(text, diagnostic as Diagnostic)[0]?.label).toEqual({
			key: "quick_fix_replace_with",
			inputs: { value: "internal" },
		});
	});
});

describe("core/nesting: the scope of an H3 or H4 heading", () => {
	const nested = (text: string) =>
		byHand(text, "- [ ] item", "core/nesting", {
			inner: "test:todos/todo",
			outer: "core/internal",
		});

	it("moves a task list out of an internal H3 scope, to just above the heading", () => {
		const text = "### One {internal}\n\n- [ ] item\n\n## Two\n";
		expect(applyDirect(text, nested(text), "move-after-container")).toBe(
			"- [ ] item\n\n### One {internal}\n\n## Two\n",
		);
	});

	it("moves it below the block before the heading, when there is one", () => {
		const text = "Intro text\n\n### One {internal}\n\n- [ ] item\n";
		expect(applyDirect(text, nested(text), "move-after-container")).toBe(
			"Intro text\n\n- [ ] item\n\n### One {internal}\n",
		);
	});

	it("moves it below an earlier heading that is not internal", () => {
		const text = "### Plain\n\n### One {internal}\n\n- [ ] item\n";
		expect(applyDirect(text, nested(text), "move-after-container")).toBe(
			"### Plain\n\n- [ ] item\n\n### One {internal}\n",
		);
	});

	it("offers the move with the label of the section", () => {
		const text = "### One {internal}\n\n- [ ] item\n";
		expect(fixesOf(text, nested(text))[0]?.label).toEqual({
			key: "quick_fix_move_before_section",
			inputs: {},
		});
	});

	it("offers nothing when a later heading of the same level has closed the scope", () => {
		const text = "### One {internal}\n\n### Two\n\n- [ ] item\n";
		expect(fixesOf(text, nested(text))).toEqual([]);
	});
});
