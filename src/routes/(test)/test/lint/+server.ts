import { error, json } from "@sveltejs/kit";
import * as v from "valibot";
import { settingsStore } from "#lib/plugin-runtime/settings-instance.ts";
import { lintRoot } from "#lib/syntax/lint.ts";
import { parse } from "#lib/syntax/parse.ts";
import { createSyntaxRegistry } from "#lib/syntax/registry.ts";
import { Temporal } from "#lib/time/temporal.ts";
import type { Values } from "@tingbok/plugin-sdk/runtime";
import type { RequestHandler } from "./$types";

/** Marks test-only code; a build without test routes must not contain it (scripts/check-no-test-routes.ts). */
const MARKER = "tingbok-test-route";
const PLUGIN = "fixture:lint" as const;

/** The fixture plugin's settings: the phrase its rule looks for, and a secret that no rule may see. */
const schemas = {
	global: v.object({
		phrase: v.optional(v.string(), "asap"),
		token: v.optional(v.pipe(v.string(), v.metadata({ secret: true }))),
	}),
	user: v.object({}),
	meetingType: v.object({}),
};

/** Every text node of the tree that contains the phrase, as a diagnostic of the rule. */
function occurrences(tree: unknown, phrase: string) {
	const found: { ruleId: string; anchor: unknown; message: unknown }[] = [];
	const visit = (node: unknown): void => {
		const current = node as {
			type?: string;
			value?: unknown;
			children?: unknown[];
			position?: { start: { offset: number }; end: { offset: number } };
		};
		if (
			current.type === "text" &&
			typeof current.value === "string" &&
			current.position !== undefined &&
			phrase !== ""
		) {
			const start =
				current.position.start.offset + current.value.indexOf(phrase);
			if (current.value.includes(phrase)) {
				found.push({
					ruleId: `${PLUGIN}/phrase:${phrase}`,
					anchor: {
						startLine: 1,
						endLine: 1,
						offsets: { start, end: start + phrase.length },
					},
					message: { key: "fixture_lint_phrase", inputs: {} },
				});
			}
		}
		for (const child of current.children ?? []) {
			visit(child);
		}
	};
	for (const child of (tree as { children: unknown[] }).children) {
		visit(child);
	}
	return found;
}

/** The fixture's lint rule: a dynamic rule whose instance is the phrase in the settings. A secret the rule can see is reported. */
const registry = createSyntaxRegistry([
	{
		pluginId: PLUGIN,
		contribution: {
			lintRules: [
				{
					id: `${PLUGIN}/phrase`,
					level: "warn",
					instances: "dynamic",
					scope: "document",
					check: (tree, ctx) => {
						const settings = ctx.settings as {
							phrase?: string;
							token?: string;
						};
						const found = occurrences(tree, settings.phrase ?? "");
						if (settings.token !== undefined) {
							found.push({
								ruleId: `${PLUGIN}/phrase:leaked`,
								anchor: {
									startLine: 1,
									endLine: 1,
									offsets: { start: 0, end: 0 },
								},
								message: { key: "fixture_lint_leaked", inputs: {} },
							});
						}
						return found as never;
					},
				},
			],
		},
	},
]);

/**
 * Test-only. `?op=set&patch=<JSON>` writes the global settings. `?op=lint&text=…` lints a text with the
 * rule, reading the settings through the instance's settings store, which is the view a browser may see
 * (no secret), and returns the diagnostics' rule IDs.
 */
async function handle(url: URL) {
	const handleFor = settingsStore().forPlugin(PLUGIN, schemas).global;
	switch (url.searchParams.get("op")) {
		case "set": {
			const patch = JSON.parse(url.searchParams.get("patch") ?? "{}") as Values;
			await handleFor.set(patch, { actor: { kind: "user", id: "test-admin" } });
			return json({ ok: true, marker: MARKER });
		}
		case "lint": {
			const text = url.searchParams.get("text") ?? "";
			const { values } = await handleFor.view();
			const diagnostics = lintRoot(parse(text, registry.parseOptions), text, {
				registry,
				context: {
					locale: "en",
					timeZone: "UTC",
					directory: [],
					attendees: [],
					earlierOccurrences: [],
					attachments: [],
				},
				rules: {
					protocol: {
						id: "protocol-1",
						date: Temporal.PlainDate.from("2026-12-09"),
						status: "draft",
					},
					type: { id: "board", shortName: "Board" },
					settings: { [PLUGIN]: values },
				},
			});
			return json({
				ruleIds: diagnostics.map((d) => d.ruleId),
				marker: MARKER,
			});
		}
		default:
			return error(400);
	}
}

/** `__TEST_ROUTES__` is the constant `false` in other builds, so the bundler drops `handle()` and the marker. */
export const GET: RequestHandler = ({ url }) =>
	__TEST_ROUTES__ ? handle(url) : error(404);
