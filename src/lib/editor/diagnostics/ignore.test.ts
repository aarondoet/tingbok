/*
 * The exact text edit of each ignore action (golden tests): a new comment, an extended comment, a
 * second comment for another reason, a YAML comment, a heading attribute, a block key (also the
 * switch from the short to the strict form) and "Remove ignore", and one undo step each.
 */
import * as Y from "@y/y";
import type { Diagnostic, SyntaxContribution } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { type LintContext, lintRoot } from "#lib/syntax/lint.ts";
import { parse } from "#lib/syntax/parse.ts";
import { createSyntaxRegistry } from "#lib/syntax/registry.ts";
import {
	applyIgnore,
	type IgnoreAction,
	ignoreAvailability,
	type IgnoreOutcome,
} from "./ignore.ts";

const rawtext = {
	lang: "rawtext",
	bare: "text",
	body: "text",
	schema: v.looseObject({}),
	lintRules: [{ id: "acme:text/todo", level: "warn", scope: "block" }],
	lintBody: (body: string) => {
		const at = body.indexOf("TODO");
		return at === -1
			? []
			: [
					{
						ruleId: "acme:text/todo",
						anchor: {
							startLine: 1,
							endLine: 1,
							offsets: { start: at, end: at + 4 },
						},
						message: { key: "acme_text_todo", inputs: {} },
					},
				];
	},
} satisfies SyntaxContribution;

const note = {
	lang: "note",
	bare: "yaml",
	body: "none",
	schema: v.looseObject({}),
} satisfies SyntaxContribution;

const memo = {
	lang: "memo",
	bare: "yaml",
	body: "markdown",
	schema: v.looseObject({}),
} satisfies SyntaxContribution;

const registry = createSyntaxRegistry([
	{ pluginId: "core", contribution: note },
	{ pluginId: "core", contribution: memo },
	{ pluginId: "acme:text", contribution: rawtext },
]);

const context: LintContext = {
	locale: "en",
	timeZone: "UTC",
	directory: [],
	attendees: [],
	earlierOccurrences: [],
	attachments: [{ name: "a.png", access: "public", mime: "image/png" }],
};

const ORIGIN = { user: "anna" };

/** The diagnostics of a text. */
function lint(text: string): Diagnostic[] {
	return lintRoot(parse(text, registry.parseOptions) as never, text, {
		registry,
		context,
	});
}

/** The first diagnostic of a rule. */
function find(text: string, ruleId: string): Diagnostic {
	const found = lint(text).find((d) => d.ruleId === ruleId);
	if (found === undefined) {
		throw new Error(`no ${ruleId} in ${text}`);
	}
	return found;
}

interface Run {
	readonly text: string;
	readonly outcome: IgnoreOutcome["status"];
	readonly undo: string;
}

/** Runs one action on the diagnostic of a rule and returns the text, the status and the undone text. */
function run(
	text: string,
	ruleId: string,
	action: IgnoreAction,
	reason?: string,
	pick: (d: Diagnostic) => boolean = () => true,
): Run {
	const doc = new Y.Doc();
	const ytext = doc.get("source");
	ytext.insert(0, text);
	const manager = new Y.UndoManager(ytext, {
		trackedOrigins: new Set([ORIGIN]),
	});
	const diagnostic = lint(text).find((d) => d.ruleId === ruleId && pick(d));
	if (diagnostic === undefined) {
		throw new Error(`no ${ruleId}`);
	}
	const { status } = applyIgnore({
		ytext,
		origin: ORIGIN,
		registry,
		target: diagnostic,
		action,
		reason,
	});
	const result = ytext.toString();
	manager.undo();
	return { text: result, outcome: status, undo: ytext.toString() };
}

const HEAD = "---\ndate: 2026-01-01\n---\n\n";

describe("Ignore this instance", () => {
	it("adds a comment at the end of the line", () => {
		const text = `${HEAD}## Item\n\n![](a.png)\n`;
		const r = run(text, "core/image-alt", "instance");
		expect(r.outcome).toBe("applied");
		expect(r.text).toBe(
			`${HEAD}## Item\n\n![](a.png) <!-- lint-ignore core/image-alt -->\n`,
		);
		expect(r.undo).toBe(text);
	});

	it("writes the reason, escaped", () => {
		const text = `${HEAD}## Item\n\n![](a.png)\n`;
		const r = run(text, "core/image-alt", "instance", 'a "logo" \\ x');
		expect(r.text).toContain(
			'<!-- lint-ignore core/image-alt reason="a \\"logo\\" \\\\ x" -->',
		);
	});

	it("extends an existing comment with the same reason", () => {
		const text = `${HEAD}## Item\n\n![](a.png) <!-- lint-ignore core/other reason="r" -->\n`;
		const r = run(text, "core/image-alt", "instance", "r");
		expect(r.text).toContain(
			'<!-- lint-ignore core/other,core/image-alt reason="r" -->',
		);
	});

	it("adds a second comment for another reason", () => {
		const text = `${HEAD}## Item\n\n![](a.png) <!-- lint-ignore core/other reason="r" -->\n`;
		const r = run(text, "core/image-alt", "instance", "s");
		expect(r.text).toContain(
			'<!-- lint-ignore core/other reason="r" --> <!-- lint-ignore core/image-alt reason="s" -->',
		);
	});

	it("does nothing when the rule is ignored already", () => {
		const text = `${HEAD}## Item\n\n![](a.png) <!-- lint-ignore core/image-alt -->\n`;
		const doc = new Y.Doc();
		const ytext = doc.get("source");
		ytext.insert(0, text);
		const outcome = applyIgnore({
			ytext,
			origin: ORIGIN,
			registry,
			target: {
				ruleId: "core/image-alt",
				level: "warn",
				anchor: {
					startLine: 7,
					endLine: 7,
					offsets: { start: text.indexOf("![]"), end: text.indexOf("![]") + 3 },
				},
			},
			action: "instance",
		});
		expect(outcome.status).toBe("unchanged");
		expect(ytext.toString()).toBe(text);
	});

	it("writes inside a multi-line paragraph at the end of the anchor's line", () => {
		const text = `${HEAD}## Item\n\n![](a.png)\nsecond line\n`;
		const r = run(text, "core/image-alt", "instance");
		expect(r.text).toBe(
			`${HEAD}## Item\n\n![](a.png) <!-- lint-ignore core/image-alt -->\nsecond line\n`,
		);
	});

	it("requires a reason for an error and refuses a long one", () => {
		const text = `${HEAD}## Item\n\n\`\`\`note\nsome: body\n---\nx\n\`\`\`\n`;
		const d = lint(text).find((x) => x.level === "error");
		if (d === undefined) {
			return;
		}
		const doc = new Y.Doc();
		const ytext = doc.get("source");
		ytext.insert(0, text);
		const base = {
			ytext,
			origin: ORIGIN,
			registry,
			target: d,
			action: "instance" as const,
		};
		expect(applyIgnore(base).status).toBe("reason-required");
		expect(applyIgnore({ ...base, reason: "x".repeat(201) }).status).toBe(
			"reason-required",
		);
	});

	it("refuses a critical diagnostic", () => {
		const text = "No date here\n";
		const d = find(text, "core/date-missing");
		const doc = new Y.Doc();
		const ytext = doc.get("source");
		ytext.insert(0, text);
		expect(
			applyIgnore({
				ytext,
				origin: ORIGIN,
				registry,
				target: d,
				action: "instance",
			}).status,
		).toBe("unavailable");
	});
});

/** A target at a line of a text, with the rule and level given. */
function targetAt(
	text: string,
	needle: string,
	ruleId = "core/unknown-key",
): Diagnostic {
	const start = text.indexOf(needle);
	const line = text.slice(0, start).split("\n").length;
	return {
		ruleId,
		level: "warn",
		anchor: {
			startLine: line,
			endLine: line,
			offsets: { start, end: start + needle.length },
		},
		message: { key: "m", inputs: {} },
	};
}

/** Applies an action to a hand-made target; returns the text and the status. */
function apply(
	text: string,
	target: Diagnostic,
	action: IgnoreAction,
	reason?: string,
) {
	const doc = new Y.Doc();
	const ytext = doc.get("source");
	ytext.insert(0, text);
	const { status } = applyIgnore({
		ytext,
		origin: ORIGIN,
		registry,
		target,
		action,
		reason,
	});
	return { status, text: ytext.toString() };
}

describe("YAML comment", () => {
	it("writes the comment form in the protocol's front matter and removes it", () => {
		const text = "---\ndate: 2026-01-01\nbogus: 1\n---\n\nText\n";
		const added = apply(text, targetAt(text, "bogus"), "instance");
		expect(added).toEqual({
			status: "applied",
			text: "---\ndate: 2026-01-01\nbogus: 1 # lint-ignore core/unknown-key\n---\n\nText\n",
		});
		const extended = apply(
			added.text,
			targetAt(added.text, "bogus", "core/other"),
			"instance",
		);
		expect(extended.text).toContain(
			"# lint-ignore core/unknown-key,core/other\n",
		);
		const again = apply(added.text, targetAt(added.text, "bogus"), "instance");
		expect(again.status).toBe("unchanged");
		const removed = apply(
			added.text,
			{
				...targetAt(added.text, "bogus"),
				suppression: { scope: "instance" },
			},
			"remove",
		);
		expect(removed).toEqual({ status: "applied", text });
	});

	it("refuses a line where the comment would change the data", () => {
		const text = "---\ndate: 2026-01-01\nnotes: |\n  one\n---\n\nText\n";
		expect(apply(text, targetAt(text, "one"), "instance").status).toBe(
			"unavailable",
		);
	});

	it("writes into the front matter of a block", () => {
		const text = `${HEAD}\`\`\`note\nname: x\nbogus: 1\n\`\`\`\n`;
		const added = apply(text, targetAt(text, "bogus"), "instance", "why");
		expect(added.text).toContain(
			'bogus: 1 # lint-ignore core/unknown-key reason="why"',
		);
		const removed = apply(
			added.text,
			{
				...targetAt(added.text, "bogus"),
				suppression: { scope: "instance", reason: "why" },
			},
			"remove",
		);
		expect(removed.text).toBe(text);
	});
});

describe("Ignore in this agenda item", () => {
	it("adds the attribute to the heading", () => {
		const text = `${HEAD}## Item\n\n![](a.png)\n`;
		const r = run(text, "core/image-alt", "agenda-item");
		expect(r.outcome).toBe("applied");
		expect(r.text).toBe(
			`${HEAD}## Item {lint-ignore=core/image-alt}\n\n![](a.png)\n`,
		);
		expect(r.undo).toBe(text);
	});

	it("extends the attribute and writes a reason", () => {
		const text = `${HEAD}## Item {lint-ignore=core/other reason=why}\n\n![](a.png)\n`;
		const r = run(text, "core/image-alt", "agenda-item", "why");
		expect(r.text).toContain(
			"{lint-ignore=core/other,core/image-alt reason=why}",
		);
		const conflict = run(text, "core/image-alt", "agenda-item", "else");
		expect(conflict.outcome).toBe("reason-conflict");
		expect(conflict.text).toBe(text);
	});

	it("refuses a reason that an attribute cannot hold", () => {
		const text = `${HEAD}## Item\n\n![](a.png)\n`;
		const r = run(text, "core/image-alt", "agenda-item", "a <b>");
		expect(r.outcome).toBe("unwritable-reason");
	});
});

describe("Ignore in this block", () => {
	const text = `${HEAD}## Item\n\n\`\`\`rawtext\nsome TODO here\n\`\`\`\n`;

	it("switches the block to the strict form and adds the key", () => {
		const r = run(text, "acme:text/todo", "block");
		expect(r.outcome).toBe("applied");
		expect(r.text).toContain(
			"```rawtext\n---\nlint-ignore:\n  - rule: acme:text/todo\n---\nsome TODO here\n```",
		);
		expect(r.undo).toBe(text);
	});

	it("adds an entry with a reason to an existing key", () => {
		const strict = `${HEAD}## Item\n\n\`\`\`rawtext\n---\nlint-ignore:\n  - rule: acme:text/other\n---\nsome TODO here\n\`\`\`\n`;
		const r = run(strict, "acme:text/todo", "block", "fine");
		expect(r.text).toContain(
			"  - rule: acme:text/other\n  - rule: acme:text/todo\n    reason: fine\n",
		);
	});

	it("is the only action offered in a raw body", () => {
		const d = find(text, "acme:text/todo");
		const tree = parse(text, registry.parseOptions) as never;
		expect(ignoreAvailability(tree, d)).toMatchObject({
			block: true,
			instance: false,
			agendaItem: false,
		});
	});
});

describe("Remove ignore", () => {
	const instance = (comment: string) =>
		`${HEAD}## Item\n\n![](a.png) ${comment}\n`;

	function removal(text: string, ruleId = "core/image-alt"): Run {
		return run(text, ruleId, "remove");
	}

	it("removes a whole comment", () => {
		const text = instance("<!-- lint-ignore core/image-alt -->");
		const r = removal(text);
		expect(r.outcome).toBe("applied");
		expect(r.text).toBe(`${HEAD}## Item\n\n![](a.png)\n`);
		expect(r.undo).toBe(text);
	});

	it("keeps the other rules of a comment and their reason", () => {
		const r = removal(
			instance('<!-- lint-ignore core/image-alt,core/other reason="r" -->'),
		);
		expect(r.text).toContain('<!-- lint-ignore core/other reason="r" -->');
	});

	it("removes the heading attribute", () => {
		const text = `${HEAD}## Item {lint-ignore=core/image-alt reason=why}\n\n![](a.png)\n`;
		const r = removal(text);
		expect(r.text).toBe(`${HEAD}## Item\n\n![](a.png)\n`);
	});

	it("removes one rule from a heading attribute", () => {
		const text = `${HEAD}## Item {lint-ignore=core/image-alt,core/other}\n\n![](a.png)\n`;
		const r = removal(text);
		expect(r.text).toContain("{lint-ignore=core/other}");
	});

	it("removes a block key entry and then the key", () => {
		const text = `${HEAD}\`\`\`rawtext\n---\nlint-ignore:\n  - rule: acme:text/todo\n---\nsome TODO\n\`\`\`\n`;
		const r = removal(text, "acme:text/todo");
		expect(r.outcome).toBe("applied");
		expect(r.text).toBe(`${HEAD}\`\`\`rawtext\nsome TODO\n\`\`\`\n`);
	});
});

describe("where the actions apply", () => {
	const text = `${HEAD}## One\n\n![](a.png)\n\n## Two\n\n![](a.png)\n`;

	it("offers what the place allows", () => {
		const tree = parse(text, registry.parseOptions) as never;
		const diagnostics = lint(text).filter((d) => d.ruleId === "core/image-alt");
		expect(diagnostics).toHaveLength(2);
		for (const diagnostic of diagnostics) {
			expect(ignoreAvailability(tree, diagnostic)).toEqual({
				instance: true,
				agendaItem: true,
				block: false,
				remove: false,
				reasonRequired: false,
			});
		}
		const yaml = targetAt(text, "date");
		expect(ignoreAvailability(tree, yaml)).toMatchObject({
			instance: true,
			agendaItem: false,
		});
		const before = `${HEAD}Intro\n\n## One\n`;
		expect(
			ignoreAvailability(
				parse(before, registry.parseOptions) as never,
				targetAt(before, "Intro"),
			),
		).toMatchObject({ instance: true, agendaItem: false });
	});

	it("puts the heading attribute on the item that holds the anchor", () => {
		const added = apply(
			text,
			{ ...find(text, "core/image-alt"), ...{} },
			"agenda-item",
		);
		expect(added.text).toContain("## One {lint-ignore=core/image-alt}");
		const second = lint(text).filter((d) => d.ruleId === "core/image-alt")[1];
		expect(apply(text, second as Diagnostic, "agenda-item").text).toContain(
			"## Two {lint-ignore=core/image-alt}",
		);
	});

	it("finds the agenda item and the line inside a block with a Markdown body", () => {
		const memoText = `${HEAD}\`\`\`memo\n---\nname: x\n---\n## Inner\n\n![](a.png)\n\`\`\`\n`;
		const d = find(memoText, "core/image-alt");
		const instance = apply(memoText, d, "instance");
		expect(instance.text).toContain(
			"![](a.png) <!-- lint-ignore core/image-alt -->",
		);
		const item = apply(memoText, d, "agenda-item");
		expect(item.text).toContain("## Inner {lint-ignore=core/image-alt}");
	});

	it("writes into a list item, a table cell and a line with text before the break", () => {
		const list = `${HEAD}## One\n\n- first ![](a.png)\n- second\n`;
		expect(
			apply(list, find(list, "core/image-alt"), "instance").text,
		).toContain(
			"- first ![](a.png) <!-- lint-ignore core/image-alt -->\n- second",
		);
		const table = `${HEAD}| a | b |\n| - | - |\n| ![](a.png) | x |\n`;
		expect(
			apply(table, find(table, "core/image-alt"), "instance").text,
		).toContain("<!-- lint-ignore core/image-alt -->");
		const plain = `${HEAD}## One\n\nplain words\nsecond line\n`;
		expect(
			apply(plain, targetAt(plain, "plain", "core/x"), "instance").text,
		).toContain("plain words <!-- lint-ignore core/x -->\nsecond line");
	});

	it("does not apply to something that is no line of text", () => {
		const rule = `${HEAD}## One\n\n---\n`;
		expect(apply(rule, targetAt(rule, "---\n\n---"), "instance").status).toBe(
			"unavailable",
		);
		const code = `${HEAD}\`\`\`js\nlet a;\n\`\`\`\n`;
		expect(apply(code, targetAt(code, "let a"), "instance").status).toBe(
			"unavailable",
		);
		const spanning = `${HEAD}## One\n\n*a\nb* ![](a.png)\n`;
		expect(
			apply(spanning, targetAt(spanning, "a\nb", "core/x"), "instance").status,
		).toBe("unavailable");
		const raw = `${HEAD}\`\`\`rawtext\nsome TODO\n\`\`\`\n`;
		expect(apply(raw, targetAt(raw, "TODO"), "instance").status).toBe(
			"unavailable",
		);
		expect(apply(raw, targetAt(raw, "TODO"), "agenda-item").status).toBe(
			"unavailable",
		);
		expect(apply(text, find(text, "core/image-alt"), "block").status).toBe(
			"unavailable",
		);
		const before = `${HEAD}Intro\n`;
		expect(
			apply(before, targetAt(before, "Intro", "core/x"), "agenda-item").status,
		).toBe("unavailable");
	});

	it("keeps an existing comment it cannot read, and a comment of another rule on the line", () => {
		const bare = `${HEAD}## One\n\n![](a.png) <!-- lint-ignore -->\n`;
		expect(
			apply(bare, find(bare, "core/image-alt"), "instance").text,
		).toContain("<!-- lint-ignore --> <!-- lint-ignore core/image-alt -->");
		const again = `${HEAD}## One\n\n![](a.png) <!-- lint-ignore core/image-alt -->\n`;
		expect(
			apply(again, targetAt(again, "![]", "core/image-alt"), "instance").status,
		).toBe("unchanged");
	});

	it("reports an agenda item that already ignores the rule, and one with a malformed attribute", () => {
		const done = `${HEAD}## One {lint-ignore=core/image-alt}\n\n![](a.png)\n`;
		expect(
			apply(done, targetAt(done, "![]", "core/image-alt"), "agenda-item")
				.status,
		).toBe("unchanged");
		const bad = `${HEAD}## One {lint-ignore}\n\n![](a.png)\n`;
		expect(
			apply(bad, targetAt(bad, "![]", "core/image-alt"), "agenda-item").status,
		).toBe("unavailable");
	});

	it("reports a rule that the block ignores already, and a block with a front matter it cannot read", () => {
		const done = `${HEAD}\`\`\`rawtext\n---\nlint-ignore:\n  - rule: acme:text/todo\n---\nsome TODO\n\`\`\`\n`;
		expect(
			apply(done, targetAt(done, "TODO", "acme:text/todo"), "block").status,
		).toBe("unchanged");
		const broken = `${HEAD}\`\`\`rawtext\n---\nlint-ignore: 3\n---\nsome TODO\n\`\`\`\n`;
		expect(
			apply(broken, targetAt(broken, "TODO", "acme:text/todo"), "block").status,
		).toBe("unavailable");
		const open = `${HEAD}\`\`\`rawtext\n---\nother: 1\n---\nsome TODO\n\`\`\`\n`;
		const added = apply(
			open,
			targetAt(open, "TODO", "acme:text/todo"),
			"block",
		);
		expect(added.text).toContain(
			"other: 1\nlint-ignore:\n  - rule: acme:text/todo\n",
		);
		const removed = apply(
			added.text,
			{
				...targetAt(added.text, "TODO", "acme:text/todo"),
				suppression: { scope: "block" },
			},
			"remove",
		);
		expect(removed.text).toBe(open);
	});

	it("fails closed when the edit throws", () => {
		const doc = new Y.Doc();
		const ytext = doc.get("source");
		ytext.insert(0, text);
		const broken = {
			get parseOptions(): never {
				throw new Error("broken");
			},
		} as never;
		expect(
			applyIgnore({
				ytext,
				origin: ORIGIN,
				registry: broken,
				target: targetAt(text, "![]", "core/image-alt"),
				action: "instance",
			}).status,
		).toBe("failed");
		expect(ytext.toString()).toBe(text);
	});
});

describe("Remove ignore, further cases", () => {
	const gone = (
		text: string,
		needle: string,
		rule: string,
		scope = "instance",
	) =>
		apply(
			text,
			{
				...targetAt(text, needle, rule),
				suppression: { scope: scope as "instance" },
			},
			"remove",
		);

	it("removes a comment that sits right after the text, and one after a node", () => {
		const text = `${HEAD}## One\n\nword<!-- lint-ignore core/x -->\n`;
		expect(gone(text, "word", "core/x").text).toBe(`${HEAD}## One\n\nword\n`);
		const after = `${HEAD}## One\n\n![](a.png)<!-- lint-ignore core/x -->\n`;
		expect(gone(after, "![]", "core/x").text).toBe(
			`${HEAD}## One\n\n![](a.png)\n`,
		);
		const spaced = `${HEAD}## One\n\nword <!-- lint-ignore core/x -->\n`;
		expect(gone(spaced, "word", "core/x").text).toBe(`${HEAD}## One\n\nword\n`);
	});

	it("removes one rule of a YAML comment and keeps the others", () => {
		const text = `---\ndate: 2026-01-01\nbogus: "a #b" # lint-ignore core/x,core/y reason="r"\n---\n\nText\n`;
		const one = gone(text, "bogus", "core/x");
		expect(one.text).toContain('# lint-ignore core/y reason="r"');
		const added = apply(
			`---\ndate: 2026-01-01\nbogus: "a #b"\nother: 'it''s'\n---\n\nText\n`,
			targetAt(
				`---\ndate: 2026-01-01\nbogus: "a #b"\nother: 'it''s'\n---\n\nText\n`,
				"other",
				"core/z",
			),
			"instance",
		);
		expect(added.text).toContain("other: 'it''s' # lint-ignore core/z");
	});

	it("does not remove what is not there", () => {
		const text = `---\ndate: 2026-01-01\nbogus: 1 # lint-ignore core/y\n---\n\nText\n`;
		expect(gone(text, "bogus", "core/x").status).toBe("unavailable");
		const plain = `---\ndate: 2026-01-01\nbogus: 1\n---\n\nText\n`;
		expect(gone(plain, "bogus", "core/x").status).toBe("unavailable");
		const markdown = `${HEAD}## One\n\n![](a.png)\n`;
		expect(gone(markdown, "![]", "core/image-alt").status).toBe("unavailable");
		expect(gone(markdown, "![]", "core/image-alt", "agenda-item").status).toBe(
			"unavailable",
		);
		expect(gone(markdown, "![]", "core/image-alt", "block").status).toBe(
			"unavailable",
		);
		expect(gone(markdown, "![]", "core/image-alt", "block").text).toBe(
			markdown,
		);
	});

	it("removes the attribute of a list item and of the agenda item that holds the anchor", () => {
		const item = `${HEAD}## One\n\n- first ![](a.png) {lint-ignore=core/image-alt}\n- second\n`;
		expect(gone(item, "![]", "core/image-alt", "node").text).toBe(
			`${HEAD}## One\n\n- first ![](a.png)\n- second\n`,
		);
		const two = `${HEAD}## One {lint-ignore=core/image-alt}\n\nx\n\n## Two\n\n![](a.png)\n`;
		expect(gone(two, "![]", "core/image-alt", "agenda-item").status).toBe(
			"unavailable",
		);
		const same = `${HEAD}## One {lint-ignore=core/image-alt}\n\n![](a.png)\n\n## Two\n`;
		expect(gone(same, "![]", "core/image-alt", "agenda-item").text).toContain(
			"## One\n",
		);
		const inner = `${HEAD}\`\`\`memo\n---\nname: x\n---\n## Inner {lint-ignore=core/image-alt}\n\n![](a.png)\n\`\`\`\n`;
		expect(gone(inner, "![]", "core/image-alt", "agenda-item").text).toContain(
			"## Inner\n",
		);
	});
});
