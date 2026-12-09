/*
 * Structured edits and the ID assignment pass: a structured edit is one minimal text patch (golden
 * and property tests), and the pass gives every node without an ID a new one through its owner's
 * `assign()`, writing it back as a system edit.
 *
 * The contributions here are test-only, with the identity shapes of the built-in plugins (which come
 * in later phases): meetings and motions as blocks, tasks owning every task line, a people namespace
 * with guest entries, and attendance binding that namespace to `attendees[*]`.
 */
import * as Y from "@y/y";
import type { SyntaxContribution } from "@tingbok/plugin-sdk";
import fc from "fast-check";
import * as v from "valibot";
import { beforeEach, describe, expect, it } from "vitest";
import {
	applyStructuredEdit,
	assignIds,
	minimalPatch,
	type IdentityContext,
} from "./edit.ts";
import { NestingRefusedError } from "./nesting.ts";
import { parse } from "./parse.ts";
import { createSyntaxRegistry, type SyntaxRegistry } from "./registry.ts";
import { serialize } from "./serialize.ts";

/** The next ID of a namespace: `T-1`, `T-2`, … (a counter standing in for the database sequence). */
const sequences = new Map<string, number>();
async function nextId(namespace: string): Promise<string> {
	const next = (sequences.get(namespace) ?? 0) + 1;
	sequences.set(namespace, next);
	return `${namespace}-${next}`;
}

const people: SyntaxContribution = {
	identity: {
		namespace: "P",
		assign: async (ctx) => {
			const { kind, entry } = ctx as IdentityContext;
			if (kind !== "entry" || entry?.guest === undefined) {
				return undefined;
			}
			return nextId("P");
		},
	},
};

const registry: SyntaxRegistry = createSyntaxRegistry([
	{
		pluginId: "test:meetings",
		contribution: {
			lang: "meeting",
			bare: "yaml",
			body: "markdown",
			schema: v.object({ title: v.optional(v.string()) }),
		},
	},
	{
		pluginId: "test:motions",
		contribution: {
			lang: "motion",
			bare: "yaml",
			body: "markdown",
			schema: v.object({ id: v.optional(v.string()), title: v.string() }),
			identity: {
				namespace: "M",
				activation: "compile",
				assign: () => nextId("M"),
			},
		},
	},
	{
		pluginId: "test:tasks",
		contribution: {
			lang: "task",
			schema: v.looseObject({}),
			identity: {
				namespace: "T",
				taskLines: true,
				assign: () => nextId("T"),
			},
		},
	},
	{ pluginId: "test:people", contribution: people },
	{
		pluginId: "test:attendance",
		contribution: {
			// The attaching contribution never runs `assign`; the owner of `P` does.
			identity: {
				namespace: "P",
				assign: async () => undefined,
				attach: { namespace: "P", at: { frontmatter: "attendees[*]" } },
			},
		},
	},
]);

/** A Yjs text holding `text`, with the origins of its transactions recorded. */
function documentWith(text: string) {
	const doc = new Y.Doc();
	const ytext = doc.get("source");
	ytext.insert(0, text);
	const origins: unknown[] = [];
	doc.on("afterTransaction", (transaction) => {
		if (transaction.changed.has(ytext)) {
			origins.push(transaction.origin);
		}
	});
	return { ytext, origins };
}

/** Appends a paragraph to the end of a tree: the edit used by the property test. */
function appendParagraph(text: string) {
	return (tree: { children: unknown[] }) => {
		tree.children.push({
			type: "paragraph",
			children: [{ type: "text", value: text }],
		});
	};
}

/** A string over an alphabet, of a length in [min, max]. */
function stringOf(alphabet: string[], min: number, max: number) {
	return fc
		.array(fc.constantFrom(...alphabet), { minLength: min, maxLength: max })
		.map((chars) => chars.join(""));
}

const PIECES = [
	"## Budget",
	"",
	"- [ ] Send minutes",
	"- [x] Book the room {#T-3}",
	"- [?] Printer quote",
	"plain text",
	"> a quote",
	"- an item",
];

const documentText = fc
	.array(fc.constantFrom(...PIECES), { maxLength: 12 })
	.map((lines) => `${lines.join("\n")}\n`);

describe("applyStructuredEdit", () => {
	it("writes an appended node as one insertion with the origin of the edit", () => {
		const before = "## Budget\n\n- [ ] Send minutes\n";
		const { ytext, origins } = documentWith(before);

		applyStructuredEdit(ytext, appendParagraph("Added."), "local", registry);

		expect(ytext.toString()).toBe(
			"## Budget\n\n- [ ] Send minutes\n\nAdded.\n",
		);
		expect(origins).toEqual(["local"]);
	});

	it("writes nothing when the edit leaves the text as it is", () => {
		const { ytext, origins } = documentWith(
			"## Budget\n\n- [ ] Send minutes\n",
		);

		applyStructuredEdit(ytext, () => undefined, "local", registry);

		expect(origins).toEqual([]);
	});

	it("equals the serialisation of the edited parse for any document", () => {
		fc.assert(
			fc.property(documentText, (text) => {
				const { ytext } = documentWith(text);
				applyStructuredEdit(ytext, appendParagraph("Added"), "local", registry);
				const tree = parse(text, registry.parseOptions);
				appendParagraph("Added")(tree as unknown as { children: unknown[] });
				expect(ytext.toString()).toBe(
					serialize(tree, registry, { source: text }),
				);
			}),
		);
	});
});

describe("minimalPatch", () => {
	it("has no patch for identical texts", () => {
		expect(minimalPatch("same", "same")).toBeUndefined();
	});

	it("trims the common prefix and suffix", () => {
		expect(minimalPatch("abcXdef", "abcYYdef")).toEqual({
			start: 3,
			deleteCount: 1,
			insert: "YY",
		});
	});

	it("applies to the same text it was made from, with the smallest changed region", () => {
		fc.assert(
			fc.property(
				stringOf(["a", "b", "c"], 0, 12),
				stringOf(["a", "b", "c"], 0, 12),
				(before, after) => {
					const patch = minimalPatch(before, after);
					if (patch === undefined) {
						expect(before).toBe(after);
						return;
					}
					const applied =
						before.slice(0, patch.start) +
						patch.insert +
						before.slice(patch.start + patch.deleteCount);
					expect(applied).toBe(after);
					// The oracle: the cheapest single replacement that keeps a common prefix and suffix.
					let best = Number.POSITIVE_INFINITY;
					const limit = Math.min(before.length, after.length);
					for (let keepHead = 0; keepHead <= limit; keepHead++) {
						for (let keepTail = 0; keepHead + keepTail <= limit; keepTail++) {
							if (
								before.slice(0, keepHead) !== after.slice(0, keepHead) ||
								before.slice(before.length - keepTail) !==
									after.slice(after.length - keepTail)
							) {
								continue;
							}
							const cost =
								before.length -
								keepHead -
								keepTail +
								(after.length - keepHead - keepTail);
							best = Math.min(best, cost);
						}
					}
					expect(patch.deleteCount + patch.insert.length).toBe(best);
				},
			),
		);
	});
});

describe("assignIds", () => {
	beforeEach(() => {
		sequences.clear();
	});

	const attendees = [
		"---",
		"title: Board",
		"attendees:",
		'  - { person: ben, from: "18:30" }',
		"  - { guest: Max Mustermann }",
		"---",
		"## Budget",
		"",
		"- [ ] Send minutes",
		"",
	].join("\n");

	it("gives a guest entry without an id one, and leaves a person entry alone", async () => {
		const { ytext, origins } = documentWith(attendees);

		const written = await assignIds(
			ytext,
			registry,
			{ mode: "live", protocolId: "p1", context: {} as never },
			"system",
		);

		// The guest gets its id; the person entry and the rest of the text are not touched. The task
		// line of the sample also gets its id, from the task owner.
		expect(written).toBe(2);
		expect(ytext.toString()).toBe(
			attendees
				.replace(
					"{ guest: Max Mustermann }",
					"{ guest: Max Mustermann, id: P-1 }",
				)
				.replace("- [ ] Send minutes", "- [ ] Send minutes {#T-1}"),
		);
		expect(origins).toEqual(["system"]);
	});

	it("gives a task line without an id the owner's id, as an attribute", async () => {
		const { ytext } = documentWith("## Budget\n\n- [ ] Send minutes\n");

		await assignIds(
			ytext,
			registry,
			{ mode: "live", protocolId: "p1", context: {} as never },
			"system",
		);

		expect(ytext.toString()).toContain("- [ ] Send minutes {#T-1}");
	});

	it("gives a block without an id its id in the front matter, only in compile mode", async () => {
		const motion = "---\ntitle: Quorum\n---\nText.\n";
		const block = `\`\`\`motion\n${motion}\`\`\`\n`;
		const live = documentWith(block);
		await assignIds(
			live.ytext,
			registry,
			{ mode: "live", protocolId: "p1", context: {} as never },
			"system",
		);
		expect(live.ytext.toString()).toBe(block);

		const compile = documentWith(block);
		await assignIds(
			compile.ytext,
			registry,
			{ mode: "compile", protocolId: "p1", context: {} as never },
			"system",
		);
		expect(compile.ytext.toString()).toContain("id: M-");
	});

	it("writes nothing when no owner gives an id", async () => {
		const declining = createSyntaxRegistry([
			{
				pluginId: "test:people",
				contribution: {
					identity: { namespace: "P", assign: async () => undefined },
				},
			},
			{
				pluginId: "test:attendance",
				contribution: {
					identity: {
						namespace: "P",
						assign: async () => undefined,
						attach: { namespace: "P", at: { frontmatter: "attendees[*]" } },
					},
				},
			},
		]);
		const { ytext, origins } = documentWith(attendees);

		const written = await assignIds(
			ytext,
			declining,
			{ mode: "live", protocolId: "p1", context: {} as never },
			"system",
		);

		expect(written).toBe(0);
		expect(ytext.toString()).toBe(attendees);
		expect(origins).toEqual([]);
	});

	it("gives ids to nodes that appear while the ids are being allocated", async () => {
		const { ytext } = documentWith("## Budget\n\n- [ ] Send minutes\n");
		let counter = 0;
		let appended = false;
		const racing = createSyntaxRegistry([
			{
				pluginId: "test:tasks",
				contribution: {
					lang: "task",
					schema: v.looseObject({}),
					identity: {
						namespace: "T",
						taskLines: true,
						assign: async () => {
							// Another writer appends one task while the first id is being allocated.
							if (!appended) {
								appended = true;
								ytext.insert(ytext.length, "- [ ] Another\n");
							}
							counter += 1;
							return `T-${counter}`;
						},
					},
				},
			},
		]);

		await assignIds(
			ytext,
			racing,
			{ mode: "live", protocolId: "p1", context: {} as never },
			"system",
		);

		const text = ytext.toString();
		expect(text).toContain("- [ ] Send minutes {#T-1}");
		expect(text).toContain("- [ ] Another {#T-2}");
	});

	it("gives every guest an id once, and a second run writes nothing", async () => {
		const guestLine = stringOf(["A", "B", "C", "x", "y"], 1, 4);
		await fc.assert(
			fc.asyncProperty(
				fc.array(
					fc.oneof(
						guestLine.map((name) => `  - { guest: ${name} }`),
						fc.constant("  - anna"),
						fc.constant("  - { person: ben }"),
					),
					{ maxLength: 6 },
				),
				async (entries) => {
					const text = [
						"---",
						"attendees:",
						...entries,
						"---",
						"## Budget",
						"",
					].join("\n");
					const { ytext } = documentWith(text);
					await assignIds(
						ytext,
						registry,
						{ mode: "live", protocolId: "p1", context: {} as never },
						"system",
					);
					const after = ytext.toString();
					const ids = [...after.matchAll(/id: (P-\d+)/g)].map((m) => m[1]);
					expect(new Set(ids).size).toBe(ids.length);
					const guests = entries.filter((line) =>
						line.includes("guest:"),
					).length;
					expect(ids.length).toBe(guests);
					expect(after.match(/person: ben(?!, id)/g)?.length ?? 0).toBe(
						entries.filter((line) => line.includes("person: ben")).length,
					);
					const second = await assignIds(
						ytext,
						registry,
						{ mode: "live", protocolId: "p1", context: {} as never },
						"system",
					);
					expect(second).toBe(0);
				},
			),
		);
	});
});

describe("the nodes the pass leaves alone", () => {
	beforeEach(() => {
		sequences.clear();
	});

	/** The sample registry plus a block whose namespace binds to its own front matter, and one that attaches. */
	const wide = createSyntaxRegistry([
		...registry.registrations,
		{
			pluginId: "test:rosters",
			contribution: {
				lang: "roster",
				bare: "yaml",
				body: "markdown",
				schema: v.object({}),
				identity: {
					namespace: "R",
					at: { frontmatter: "entries[*]" },
					assign: () => nextId("R"),
				},
			},
		},
		{
			pluginId: "test:minutes",
			contribution: {
				lang: "minutes",
				bare: "yaml",
				body: "markdown",
				schema: v.object({}),
				identity: {
					namespace: "N",
					assign: () => nextId("N"),
					attach: { namespace: "P", at: { frontmatter: "people" } },
				},
			},
		},
	]);

	/** The same registry with the people namespace compile-activated. */
	const compileOnly = createSyntaxRegistry(
		registry.registrations.map((registration) =>
			registration.pluginId === "test:people"
				? {
						pluginId: "test:people",
						contribution: {
							identity: {
								namespace: "P",
								activation: "compile" as const,
								assign: people.identity?.assign as never,
							},
						},
					}
				: registration,
		),
	);

	const options = {
		mode: "live",
		protocolId: "p1",
		context: {} as never,
	} as const;

	it("gives no ID to a block whose namespace binds to its front matter, to an attaching block, or to one with an error or an ID", async () => {
		const text = [
			"```roster",
			"entries: []",
			"```",
			"",
			"```minutes",
			"title: x",
			"```",
			"",
			"```motion",
			"title: [unclosed",
			"```",
			"",
			"```motion",
			"id: M-9",
			"title: Quorum",
			"```",
			"",
		].join("\n");
		const { ytext, origins } = documentWith(text);

		expect(
			await assignIds(ytext, wide, { ...options, mode: "compile" }, "system"),
		).toBe(0);
		expect(ytext.toString()).toBe(text);
		expect(origins).toEqual([]);
	});

	it("gives an ID to a block without any front matter, in compile mode", async () => {
		const { ytext } = documentWith("```motion\n```\n");

		await assignIds(ytext, wide, { ...options, mode: "compile" }, "system");

		expect(ytext.toString()).toContain("id: M-1");
	});

	it("leaves the front matter alone when its YAML is broken or its list is not a list", async () => {
		const broken = "---\nattendees: [oops\n---\n## Budget\n";
		const scalar = "---\nattendees: nobody\n---\n## Budget\n";
		for (const text of [broken, scalar]) {
			const { ytext } = documentWith(text);
			expect(await assignIds(ytext, registry, options, "system")).toBe(0);
			expect(ytext.toString()).toBe(text);
		}
	});

	it("gives no ID to an entry that has one, and none to a namespace that is compile-activated in live mode", async () => {
		const text =
			"---\nattendees:\n  - { guest: Max, id: P-5 }\n  - { guest: Ann }\n---\n";
		const { ytext } = documentWith(text);
		expect(await assignIds(ytext, compileOnly, options, "system")).toBe(0);
		expect(ytext.toString()).toBe(text);

		const compiled = documentWith(text);
		expect(
			await assignIds(
				compiled.ytext,
				compileOnly,
				{ ...options, mode: "compile" },
				"system",
			),
		).toBe(1);
		expect(compiled.ytext.toString()).toContain("{ guest: Ann, id: P-1 }");
	});

	it("gives IDs to task lines without one, and keeps the others and the plain items", async () => {
		const text = "- [x] Done {#T-3}\n- an item\n- [ ] Send minutes\n";
		const { ytext } = documentWith(text);

		await assignIds(ytext, registry, options, "system");

		expect(ytext.toString()).toBe(
			"- [x] Done {#T-3}\n- an item\n- [ ] Send minutes {#T-1}\n",
		);
	});

	it("drops an ID whose task line changed while the ID was allocated", async () => {
		const { ytext } = documentWith("- [ ] Send minutes\n");
		const racing = createSyntaxRegistry([
			{
				pluginId: "test:tasks",
				contribution: {
					lang: "task",
					schema: v.looseObject({}),
					identity: {
						namespace: "T",
						taskLines: true,
						assign: async () => {
							ytext.delete(ytext.length - 1, 1);
							ytext.insert(ytext.length, "!\n");
							return "T-7";
						},
					},
				},
			},
		]);

		expect(await assignIds(ytext, racing, options, "system")).toBe(0);
		expect(ytext.toString()).toBe("- [ ] Send minutes!\n");
	});

	it("gives no task-line ID when no namespace owns task lines", async () => {
		const text = "- [ ] Send minutes\n";
		const { ytext } = documentWith(text);
		const noTasks = createSyntaxRegistry(
			registry.registrations.filter((r) => r.pluginId !== "test:tasks"),
		);

		expect(await assignIds(ytext, noTasks, options, "system")).toBe(0);
		expect(ytext.toString()).toBe(text);
	});
});

describe("minimal patches around surrogate pairs and removals", () => {
	it("does not split a surrogate pair at either end of the change", () => {
		expect(minimalPatch("a😀", "a😁")).toEqual({
			start: 1,
			deleteCount: 2,
			insert: "😁",
		});
		expect(minimalPatch("😀", "🨀")).toEqual({
			start: 0,
			deleteCount: 2,
			insert: "🨀",
		});
	});

	it("writes a removed node as a deletion", () => {
		const { ytext } = documentWith("## Budget\n\n- [ ] Send minutes\n");
		applyStructuredEdit(
			ytext,
			(tree) => {
				tree.children.pop();
			},
			"local",
			registry,
		);
		expect(ytext.toString()).toBe("## Budget\n");
	});
});

describe("task lines with a hard line break", () => {
	it("gives the task line its ID, whose signature reads the break as empty text", async () => {
		const { ytext } = documentWith("- [ ] Send  \n  minutes\n");

		const written = await assignIds(
			ytext,
			registry,
			{ mode: "live", protocolId: "p1", context: {} as never },
			"system",
		);

		expect(written).toBe(1);
		expect(ytext.toString()).toContain("{#T-1}");
	});
});

describe("the nesting refusal of a structured edit", () => {
	const motionText = "```motion\n---\ntitle: Budget\n---\nText\n```\n";

	it("refuses an edit that nests a task line in a motion, and writes nothing", () => {
		const { ytext, origins } = documentWith(motionText);
		const addTask = (tree: { children: unknown[] }) => {
			const motion = tree.children.find(
				(node) => (node as { lang?: string }).lang === "motion",
			) as { children: unknown[] };
			motion.children.push({
				type: "list",
				ordered: false,
				spread: false,
				children: [
					{
						type: "listItem",
						spread: false,
						checked: null,
						status: "open",
						children: [
							{
								type: "paragraph",
								children: [{ type: "text", value: "Send minutes" }],
							},
						],
					},
				],
			});
		};

		expect(() =>
			applyStructuredEdit(ytext, addTask, "local", registry),
		).toThrow(NestingRefusedError);
		expect(ytext.toString()).toBe(motionText);
		expect(origins).toEqual([]);
	});

	it("does not refuse an edit that leaves a violation the text already had as it is", () => {
		const { ytext } = documentWith(
			"```motion\n---\ntitle: Budget\n---\n- [ ] Send minutes\n```\n",
		);

		applyStructuredEdit(ytext, appendParagraph("Added."), "local", registry);

		expect(ytext.toString()).toContain("Added.");
	});
});
