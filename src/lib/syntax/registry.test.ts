/*
 * The syntax registry: contributions are checked for conflicts when they are
 * registered, and every conflict is reported in one error.
 */
import type { SyntaxContribution } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { CORE_TRIGGERS, TAG_RULE } from "./inline.ts";
import {
	createSyntaxRegistry,
	RESERVED_FIELDS,
	SyntaxRegistryError,
	type Registration,
} from "./registry.ts";
import { CORE_STATUSES } from "./taskline.ts";

const schema = v.object({ owner: v.optional(v.string()) });

function plugin(
	pluginId: string,
	contribution: SyntaxContribution,
): Registration {
	return { pluginId, contribution };
}

/** The problems a set of registrations is rejected for. */
function problemsOf(...registrations: Registration[]): string[] {
	try {
		createSyntaxRegistry(registrations);
	} catch (error) {
		expect(error).toBeInstanceOf(SyntaxRegistryError);
		return [...(error as SyntaxRegistryError).problems];
	}
	throw new Error("expected the registry to reject the contributions");
}

describe("createSyntaxRegistry", () => {
	it("accepts the documentation of a block type and of its shorthand", () => {
		const motion = plugin("acme:votes", {
			lang: "vote",
			schema,
			abbreviation: {},
			docs: {
				description: { key: "vote" } as never,
				example: "```vote\n```",
				shorthand: "vote",
			},
		});
		expect(createSyntaxRegistry([motion]).blockFor("vote")).toBe(motion);
	});

	it("rejects documentation that describes nothing the plugin contributes", () => {
		const docs = { description: { key: "vote" } as never, example: "" };
		expect(problemsOf(plugin("acme:none", { docs }))).toEqual([
			expect.stringContaining("docs without a block type"),
		]);
		expect(
			problemsOf(
				plugin("acme:votes", {
					lang: "vote",
					schema,
					docs: { ...docs, shorthand: "vote" },
				}),
			),
		).toEqual([
			expect.stringContaining("a documented shorthand needs an abbreviation"),
		]);
	});

	it("starts with core's status characters and triggers and no block types", () => {
		const registry = createSyntaxRegistry([]);
		expect(registry.statuses).toEqual([...CORE_STATUSES]);
		expect(registry.inlineTriggers).toEqual([]);
		expect(registry.blockFor("motion")).toBeUndefined();
		expect(registry.parseOptions).toEqual({
			statuses: [...CORE_STATUSES],
			inlineTriggers: [],
			blocks: registry.parseOptions.blocks,
		});
		expect(registry.parseOptions.blocks.find("motion")).toBeUndefined();
	});

	it("finds block types by their lang and their aliases", () => {
		const motion = plugin("builtin:motions", {
			lang: "motion",
			aliases: ["decision"],
			schema,
		});
		const registry = createSyntaxRegistry([motion]);
		expect(registry.blockFor("motion")).toBe(motion);
		expect(registry.blockFor("decision")).toBe(motion);
		expect(registry.blockFor("todo")).toBeUndefined();
	});

	it("adds plugin status characters and inline triggers, after core's", () => {
		const trigger = {
			trigger: "!",
			pattern: /!\w+/,
			toNode: () => ({ type: "bang", access: "public" as const }),
		};
		const registry = createSyntaxRegistry([
			plugin("builtin:todos", {
				checkboxStates: [
					{ char: "!", status: "urgent", label: { key: "urgent" } as never },
				],
				inlineTriggers: [trigger],
			}),
		]);
		expect(registry.statuses.at(-1)).toEqual({
			char: "!",
			status: "urgent",
			label: { key: "urgent" },
		});
		expect(registry.statuses).toHaveLength(CORE_STATUSES.length + 1);
		expect(registry.inlineTriggers.map((t) => t.trigger)).toEqual(["!"]);
		expect(registry.parseOptions.inlineTriggers).toEqual(
			registry.inlineTriggers,
		);
	});

	it("gives a fingerprint that changes with the parse rules and not with other fields", () => {
		const base = createSyntaxRegistry([]).fingerprint();
		const withTrigger = createSyntaxRegistry([
			plugin("p:one", {
				inlineTriggers: [
					{
						trigger: "!",
						pattern: /!x/,
						toNode: () => ({ type: "x", access: "public" as const }),
					},
				],
			}),
		]).fingerprint();
		// A block type changes how fences are read, so its name and modes are part of the fingerprint.
		const block = createSyntaxRegistry([
			plugin("p:two", { lang: "other", schema }),
		]).fingerprint();
		const renamed = createSyntaxRegistry([
			plugin("p:two", { lang: "renamed", schema }),
		]).fingerprint();
		expect(withTrigger).not.toBe(base);
		expect(block).not.toBe(base);
		expect(renamed).not.toBe(block);
	});

	it("keeps core's trigger names reserved", () => {
		expect(CORE_TRIGGERS).toEqual(["@", "#", "[["]);
		expect(TAG_RULE.trigger).toBe("#");
	});

	describe("conflicts", () => {
		it("rejects a lang claimed twice, and a lang that is another block's alias", () => {
			const problems = problemsOf(
				plugin("p:a", { lang: "motion", schema }),
				plugin("p:b", { lang: "motion", schema }),
				plugin("p:c", { lang: "todo", aliases: ["motion"], schema }),
			);
			expect(problems).toEqual([
				'block type "motion" is claimed by p:a and p:b',
				'block alias "motion" is claimed by p:a and p:c',
			]);
		});

		it("rejects a status identifier that core or another plugin already holds, and one that is not kebab-case", () => {
			const state = (char: string, status: string) => ({
				char,
				status,
				label: { key: status } as never,
			});
			expect(
				problemsOf(
					plugin("builtin:todos", {
						checkboxStates: [state("!", "resolved"), state(">", "Deferred")],
					}),
					plugin("builtin:motions", {
						checkboxStates: [state("~", "urgent")],
					}),
					plugin("builtin:mail", {
						checkboxStates: [state("^", "urgent")],
					}),
				),
			).toEqual([
				'plugin builtin:todos: status "Deferred" is not kebab-case',
				'status "resolved" is claimed by core and builtin:todos',
				'status "urgent" is claimed by builtin:motions and builtin:mail',
			]);
		});

		it("rejects an alias claimed twice", () => {
			expect(
				problemsOf(
					plugin("p:a", { lang: "a", aliases: ["x"], schema }),
					plugin("p:b", { lang: "b", aliases: ["x"], schema }),
				),
			).toEqual(['block alias "x" is claimed by p:a and p:b']);
		});

		it("rejects a checkbox character that core or another plugin holds, and one that is not a character", () => {
			const problems = problemsOf(
				plugin("p:a", {
					checkboxStates: [{ char: "x", status: "x", label: {} as never }],
				}),
				plugin("p:b", {
					checkboxStates: [{ char: "%", status: "a", label: {} as never }],
				}),
				plugin("p:c", {
					checkboxStates: [{ char: "%", status: "b", label: {} as never }],
				}),
				plugin("p:d", {
					checkboxStates: [{ char: "ab", status: "c", label: {} as never }],
				}),
			);
			expect(problems).toEqual([
				'plugin p:d: checkbox state "ab" is not one character',
				'checkbox state "x" is claimed by core and p:a',
				'checkbox state "%" is claimed by p:b and p:c',
			]);
		});

		it("rejects an inline trigger that core or another plugin holds", () => {
			const trigger = (name: string) => ({
				trigger: name,
				pattern: /x/,
				toNode: () => ({ type: "x", access: "public" as const }),
			});
			const problems = problemsOf(
				plugin("p:a", { inlineTriggers: [trigger("@")] }),
				plugin("p:b", { inlineTriggers: [trigger("!")] }),
				plugin("p:c", { inlineTriggers: [trigger("!")] }),
			);
			expect(problems).toEqual([
				'inline trigger "@" is claimed by core and p:a',
				'inline trigger "!" is claimed by p:b and p:c',
			]);
		});

		it("rejects an identity namespace claimed twice, but not an attach to it", () => {
			const problems = problemsOf(
				plugin("p:a", {
					identity: { namespace: "T", assign: async () => "1" },
				}),
				plugin("p:b", {
					identity: { namespace: "T", assign: async () => "2" },
				}),
				plugin("p:c", {
					identity: {
						namespace: "T",
						attach: { namespace: "T", at: { frontmatter: "a" } },
						assign: async () => "3",
					},
				}),
			);
			expect(problems).toEqual([
				'identity namespace "T" is claimed by p:a and p:b',
			]);
		});

		it("rejects two owners of the task lines", () => {
			const problems = problemsOf(
				plugin("p:a", {
					lang: "a",
					schema: v.looseObject({}),
					identity: {
						namespace: "T",
						taskLines: true,
						assign: async () => "1",
					},
				}),
				plugin("p:b", {
					lang: "b",
					schema: v.looseObject({}),
					identity: {
						namespace: "U",
						taskLines: true,
						assign: async () => "2",
					},
				}),
			);
			expect(problems).toEqual([
				'task-line owner "task lines" is claimed by p:a and p:b',
			]);
		});

		it("exposes the registrations in registration order", () => {
			const first = plugin("p:a", {
				identity: { namespace: "T", assign: async () => "1" },
			});
			const second = plugin("p:b", { lang: "motion", schema: v.object({}) });
			expect(createSyntaxRegistry([first, second]).registrations).toEqual([
				first,
				second,
			]);
		});

		it("rejects an attach to a namespace that is not registered", () => {
			const problems = problemsOf(
				plugin("p:a", {
					identity: {
						namespace: "A",
						attach: { namespace: "Z", at: { frontmatter: "k" } },
						assign: async () => "1",
					},
				}),
			);
			expect(problems).toEqual([
				'plugin p:a: the namespace "Z" to attach is not registered',
			]);
		});

		it("accepts an attach to a namespace another plugin owns", () => {
			const registry = createSyntaxRegistry([
				plugin("p:owner", {
					identity: { namespace: "P", assign: async () => "1" },
				}),
				plugin("p:attached", {
					identity: {
						namespace: "P",
						attach: { namespace: "P", at: { frontmatter: "attendees[*]" } },
						assign: async () => "2",
					},
				}),
			]);
			expect(registry.blockFor("missing")).toBeUndefined();
		});

		it("rejects a front-matter key bound twice, and the reserved lint-ignore key", () => {
			const problems = problemsOf(
				plugin("p:a", {
					identity: {
						namespace: "A",
						at: { frontmatter: "people" },
						assign: async () => "1",
					},
				}),
				plugin("p:b", {
					identity: {
						namespace: "B",
						at: { frontmatter: "people" },
						assign: async () => "2",
					},
				}),
				plugin("p:c", {
					identity: {
						namespace: "C",
						at: { frontmatter: "lint-ignore" },
						assign: async () => "3",
					},
				}),
			);
			expect(problems).toEqual([
				'front-matter key "people" is claimed by p:a and p:b',
				'plugin p:c: the front-matter key "lint-ignore" is reserved by core',
			]);
		});

		it("rejects a plugin field named like a reserved key", () => {
			const reserved = v.object(
				Object.fromEntries(
					RESERVED_FIELDS.map((key) => [key, v.optional(v.string())]),
				),
			);
			expect(
				problemsOf(plugin("p:a", { lang: "a", schema: reserved })),
			).toEqual([
				'plugin p:a: the field "lint-ignore" is reserved by core',
				'plugin p:a: the field "reason" is reserved by core',
			]);
		});

		it("rejects a block type without a schema", () => {
			expect(problemsOf(plugin("p:a", { lang: "a" }))).toEqual([
				'plugin p:a: block type "a" has no schema',
			]);
		});

		it("rejects the bare and body combinations that do not fit", () => {
			expect(
				problemsOf(
					plugin("p:a", { lang: "a", schema, bare: "text" }),
					plugin("p:b", { lang: "b", schema, body: "text", bare: "markdown" }),
				),
			).toEqual([
				'plugin p:a: block type "a" has bare text without body text',
				'plugin p:b: block type "b" has markdown bare content with body text',
			]);
		});

		it("accepts bare text with text bodies, and lintBody with a text body", () => {
			const registry = createSyntaxRegistry([
				plugin("p:a", {
					lang: "a",
					schema,
					body: "text",
					bare: "text",
					lintBody: () => [],
				}),
			]);
			expect(registry.blockFor("a")).toBeDefined();
		});

		it("rejects lintBody or bodyText without a text body", () => {
			expect(
				problemsOf(
					plugin("p:a", {
						lang: "a",
						schema,
						body: "markdown",
						lintBody: () => [],
					}),
					plugin("p:b", { lang: "b", schema, bodyText: () => "" }),
				),
			).toEqual([
				'plugin p:a: lintBody and bodyText need body: "text"',
				'plugin p:b: lintBody and bodyText need body: "text"',
			]);
		});

		it("rejects aliases without a block type", () => {
			expect(problemsOf(plugin("p:a", { aliases: ["x"] }))).toEqual([
				"plugin p:a: aliases without a block type",
			]);
		});

		it("checks abbreviation names, which default to the lang, and their aliases", () => {
			const abbreviation = (name?: string, aliases?: string[]) => ({
				abbreviation: { name, aliases },
			});
			expect(
				problemsOf(
					plugin("p:a", abbreviation("ab", ["x"])),
					plugin("p:b", abbreviation("ab")),
					plugin("p:c", abbreviation(undefined, ["x"])),
					plugin("p:d", abbreviation()),
				),
			).toEqual([
				'abbreviation "ab" is claimed by p:a and p:b',
				"plugin p:c: an abbreviation needs a name or a block type",
				'abbreviation alias "x" is claimed by p:a and p:c',
				"plugin p:d: an abbreviation needs a name or a block type",
			]);
		});

		it("takes an abbreviation name from the lang", () => {
			const registry = createSyntaxRegistry([
				plugin("p:a", { lang: "a", schema, abbreviation: {} }),
			]);
			expect(registry.blockFor("a")).toBeDefined();
		});

		it("rejects lint rules outside the plugin's namespace, not kebab-case, or named twice", () => {
			const rule = (id: string, aliases?: string[]) => ({
				id,
				level: "warn" as const,
				aliases,
				check: () => [],
			});
			expect(
				problemsOf(
					plugin("p:a", {
						lintRules: [
							rule("p:a/ok-rule"),
							rule("p:a/Not_Kebab"),
							rule("other/rule"),
							rule("p:a/alt", ["p:a/ok-rule"]),
						],
					}),
				),
			).toEqual([
				'plugin p:a: lint rule "p:a/Not_Kebab" is not in the plugin\'s namespace or not kebab-case',
				'plugin p:a: lint rule "other/rule" is not in the plugin\'s namespace or not kebab-case',
				'lint rule alias "p:a/ok-rule" is claimed by p:a and p:a',
			]);
		});

		it("rejects a lint rule alias that another rule holds", () => {
			expect(
				problemsOf(
					plugin("p:a", {
						lintRules: [
							{
								id: "p:a/one",
								level: "warn",
								aliases: ["p:a/two"],
								check: () => [],
							},
							{ id: "p:a/two", level: "info", check: () => [] },
						],
					}),
				),
			).toEqual(['lint rule "p:a/two" is claimed by p:a and p:a']);
		});

		it("rejects a lint rule without a valid level, scope or instances, or without a check or a lintBody", () => {
			expect(
				problemsOf(
					plugin("p:a", {
						lintRules: [
							{ id: "p:a/level", level: "fatal", check: () => [] } as never,
							{
								id: "p:a/scope",
								level: "warn",
								scope: "file",
								check: () => [],
							} as never,
							{
								id: "p:a/instances",
								level: "warn",
								instances: "many",
								check: () => [],
							} as never,
							{ id: "p:a/unchecked", level: "warn" },
						],
					}),
				),
			).toEqual([
				'plugin p:a: lint rule "p:a/level" has no level of info, warn, error or critical',
				'plugin p:a: lint rule "p:a/scope" has no scope of block or document',
				'plugin p:a: lint rule "p:a/instances" has no instances of static or dynamic',
				'plugin p:a: lint rule "p:a/unchecked" has no check, and its block type has no lintBody to report it',
			]);
		});

		it("accepts a rule without a check when its block type's lintBody reports it", () => {
			const reported = {
				lang: "a",
				bare: "text",
				body: "text",
				schema,
				lintBody: () => [],
				lintRules: [{ id: "p:a/reported", level: "warn" }],
			} as unknown as SyntaxContribution;
			expect(() =>
				createSyntaxRegistry([{ pluginId: "p:a", contribution: reported }]),
			).not.toThrow();
		});

		it("reports every conflict in one error", () => {
			let caught: unknown;
			try {
				createSyntaxRegistry([
					plugin("p:a", { lang: "a" }),
					plugin("p:b", { lang: "a", schema }),
				]);
			} catch (error) {
				caught = error;
			}
			expect(caught).toBeInstanceOf(SyntaxRegistryError);
			expect((caught as Error).message).toContain(
				'block type "a" is claimed by p:a and p:b',
			);
			expect((caught as Error).message).toContain("has no schema");
		});
	});
});

describe("nesting in the registry", () => {
	it("computes the matrix over core's internal scope and the contributions with a kind", () => {
		const built = createSyntaxRegistry([
			plugin("p:a", {
				lang: "decision",
				schema: v.looseObject({}),
			}),
			plugin("p:b", {
				lang: "todo",
				schema: v.looseObject({}),
				nesting: { inside: { allow: ["core/internal"] } },
			}),
		]);
		expect(built.nesting.allows("p:b/todo", "core/internal")).toBe(true);
		expect(built.nesting.allows("p:a/decision", "p:b/todo")).toBe(false);
		expect(built.nesting.conflicts).toEqual([]);
		expect(built.taskLineOwner).toBeUndefined();
	});

	it("resolves a conflict between two plugins to deny and reports it", () => {
		const built = createSyntaxRegistry([
			plugin("p:a", {
				lang: "decision",
				schema: v.looseObject({}),
				nesting: { contains: { deny: ["p:b/todo"] } },
			}),
			plugin("p:b", {
				lang: "todo",
				schema: v.looseObject({}),
				nesting: { inside: { allow: ["p:a/decision"] } },
			}),
		]);
		expect(built.nesting.allows("p:b/todo", "p:a/decision")).toBe(false);
		expect(built.nesting.conflicts).toEqual([
			"p:b/todo inside p:a/decision: allowed and denied; deny wins",
		]);
	});

	it("exposes the registration that owns the task lines, whose task lines take its kind", () => {
		const owner = plugin("p:t", {
			lang: "todo",
			schema: v.looseObject({}),
			identity: {
				namespace: "T",
				taskLines: true,
				assign: async () => "1",
			},
		});
		const built = createSyntaxRegistry([owner]);
		expect(built.taskLineOwner).toBe(owner);
	});

	it("rejects a task-line owner without a block type, since its task lines need a kind", () => {
		expect(
			problemsOf(
				plugin("p:a", {
					identity: {
						namespace: "T",
						taskLines: true,
						assign: async () => "1",
					},
				}),
			),
		).toEqual([
			"plugin p:a: the task-line owner needs a block type (its task lines take its kind)",
		]);
	});
});
