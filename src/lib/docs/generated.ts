/*
 * The parts of the documentation that come from the syntax registry: the block types and the task statuses
 * of the cheat sheet, and the lint rules of the plugins on the diagnostics page. They follow the plugins that run, third-party ones included, so the pages never describe syntax the instance lacks.
 *
 * The output is Markdown that a page asks for with `<!-- generated:<part> -->`. Pure.
 */
import type { BlockDocs } from "@tingbok/plugin-sdk";
import { m } from "#lib/i18n/generated/messages.js";
import { CORE_INTERNAL_BLOCK, INTERNAL_LANG } from "#lib/syntax/internal.ts";
import { CORE_INTERNAL_KIND, kindOf } from "#lib/syntax/nesting.ts";
import type { Registration, SyntaxRegistry } from "#lib/syntax/registry.ts";

/** What the parts need of a plugin: its title, its guide and its block descriptions, in a language. */
export interface PluginTexts {
	title(plugin: string, locale: string): string;
	/** The address of the plugin's guide, if it has one. */
	guide(plugin: string): string | undefined;
	/** The text of a message of the plugin. */
	text(
		plugin: string,
		message: BlockDocs["description"],
		locale: string,
	): string;
}

/** The documentation of core's own block type. */
export const CORE_BLOCK_DOCS: BlockDocs = {
	description: m.docs_block_internal,
	example: [
		"```internal",
		"---",
		"title: Contract negotiation",
		"---",
		"Only readers with internal access see this text.",
		"```",
	].join("\n"),
};

/** The documentation of a block type, if it has any. */
export const docsOf = (block: Registration): BlockDocs | undefined =>
	block.contribution.lang === INTERNAL_LANG
		? CORE_BLOCK_DOCS
		: block.contribution.docs;

/** The block types of a registry: core's, then the plugins'. */
export const blockTypes = (registry: SyntaxRegistry): Registration[] => [
	CORE_INTERNAL_BLOCK,
	...registry.registrations.filter(
		({ contribution }) => contribution.lang !== undefined,
	),
];

/** A value as inline code, also when it holds backticks. */
const code = (value: string): string =>
	value.includes("`") ? `\`\` ${value} \`\`` : `\`${value}\``;

/** A plugin's text as plain Markdown text: its punctuation has no meaning. */
const escape = (text: string): string =>
	text.replace(/[\\`*_[\]<>|#]/g, (character) => `\\${character}`);

/** A fenced code block around a text that may hold fences itself. */
function fenced(text: string): string {
	const longest = Math.max(
		2,
		...[...text.matchAll(/`{3,}/g)].map(([run]) => run.length),
	);
	const fence = "`".repeat(longest + 1);
	return `${fence}markdown\n${text}\n${fence}`;
}

/** A field's schema as far as the cheat sheet reads it. */
interface FieldSchema {
	readonly type: string;
	readonly wrapped?: FieldSchema;
	readonly pipe?: readonly { metadata?: { undocumented?: boolean } }[];
}

/**
 * Whether a field stays out of the cheat sheet: one the app writes by itself or that has no function yet,
 * marked with `v.metadata({ undocumented: true })`.
 */
function undocumented(schema: FieldSchema): boolean {
	return (
		(schema.pipe ?? []).some(
			(action) => action.metadata?.undocumented === true,
		) ||
		(schema.wrapped !== undefined && undocumented(schema.wrapped))
	);
}

/** The fields of a block type as code, with the required ones marked. */
function fieldList(block: Registration, locale: string): string {
	const { entries } = block.contribution.schema as unknown as {
		entries?: Record<string, FieldSchema>;
	};
	return Object.entries(entries ?? {})
		.filter(([, schema]) => !undocumented(schema))
		.map(([name, schema]) =>
			schema.type === "optional"
				? code(name)
				: m.docs_field_required({ field: code(name) }, { locale }),
		)
		.join(", ");
}

/** A line of a list: a bold label and its value. */
const fact = (label: string, value: string): string =>
	`- **${label}:** ${value}`;

const guideLink = (
	plugin: string,
	locale: string,
	texts: PluginTexts,
): string => {
	const title = escape(texts.title(plugin, locale));
	const href = texts.guide(plugin);
	return href === undefined ? title : `[${title}](${href})`;
};

/** One heading per block type: what it is for, an example, its fields and where it may stand. */
function blockTypesPart(
	registry: SyntaxRegistry,
	texts: PluginTexts,
	locale: string,
): string {
	return blockTypes(registry)
		.map((block) => {
			const { pluginId, contribution } = block;
			const docs = docsOf(block);
			const isCore = pluginId === "core";
			const fields = fieldList(block, locale);
			const facts = [
				(contribution.aliases ?? []).length > 0 &&
					fact(
						m.docs_block_aliases({}, { locale }),
						contribution.aliases!.map(code).join(", "),
					),
				fields !== "" && fact(m.docs_block_fields({}, { locale }), fields),
				docs?.shorthand !== undefined &&
					fact(m.docs_block_shorthand({}, { locale }), code(docs.shorthand)),
				!isCore &&
					fact(
						m.docs_block_in_internal({}, { locale }),
						registry.nesting.allows(kindOf(block)!, CORE_INTERNAL_KIND)
							? m.docs_yes({}, { locale })
							: m.docs_no({}, { locale }),
					),
				!isCore &&
					fact(
						m.docs_plugin({}, { locale }),
						guideLink(pluginId, locale, texts),
					),
			].filter((line) => line !== false);
			const description =
				docs === undefined
					? m.docs_block_undocumented({}, { locale })
					: isCore
						? m.docs_block_internal({}, { locale })
						: escape(texts.text(pluginId, docs.description, locale));
			return [
				`### ${contribution.lang}`,
				description,
				docs && fenced(docs.example),
				facts.join("\n"),
			]
				.filter(Boolean)
				.join("\n\n");
		})
		.join("\n\n");
}

/** The task statuses: the character between the brackets and the status it stands for. */
function statusesPart(registry: SyntaxRegistry, locale: string): string {
	return [
		`| ${m.docs_status_checkbox({}, { locale })} | ${m.docs_status_name({}, { locale })} |`,
		"| --- | --- |",
		...registry.statuses.map(
			({ char, status }) =>
				`| ${code(`- [${char === "|" ? "\\|" : char}]`)} | ${code(status)} |`,
		),
	].join("\n");
}

/** The lint rules of the plugins, with the anchors their help links lead to. */
function pluginRulesPart(
	registry: SyntaxRegistry,
	texts: PluginTexts,
	locale: string,
): string {
	const levels = {
		info: m.docs_level_info,
		warn: m.docs_level_warn,
		error: m.docs_level_error,
		critical: m.docs_level_critical,
	};
	const rules = registry.registrations.flatMap(({ pluginId, contribution }) =>
		(contribution.lintRules ?? []).map((rule) => ({ pluginId, rule })),
	);
	if (rules.length === 0) return m.docs_plugin_rules_none({}, { locale });
	return rules
		.map(({ pluginId, rule }) =>
			[
				`### ${rule.id}`,
				[
					fact(
						m.docs_rule_level({}, { locale }),
						levels[rule.level]({}, { locale }),
					),
					fact(
						m.docs_rule_quick_fix({}, { locale }),
						rule.quickFixes === undefined
							? m.docs_no({}, { locale })
							: m.docs_yes({}, { locale }),
					),
					fact(
						m.docs_plugin({}, { locale }),
						guideLink(pluginId, locale, texts),
					),
				].join("\n"),
			].join("\n\n"),
		)
		.join("\n\n");
}

/** The Markdown of a generated part; empty for a part that does not exist. */
export function generatedPart(
	part: string,
	locale: string,
	registry: SyntaxRegistry,
	texts: PluginTexts,
): string {
	switch (part) {
		case "block-types":
			return blockTypesPart(registry, texts, locale);
		case "task-statuses":
			return statusesPart(registry, locale);
		case "plugin-rules":
			return pluginRulesPart(registry, texts, locale);
		default:
			return "";
	}
}
