/*
 * The Liquid templates of the mail subjects and bodies. The engine has no file system (an `include` or a
 * `render` tag finds nothing), and each render is limited in time and memory, so a template an administrator
 * wrote cannot stall a publication. The output is plain text: it is never interpreted as HTML.
 */
import { Liquid } from "liquidjs";
import { setTemplateCheck } from "./template-check.ts";
import { DEFAULT_LOCALE } from "./types.ts";

const engine = new Liquid({
	strictFilters: true,
	// Templates live in memory: without this, `include`, `render` and `layout` read files of the working directory.
	templates: {},
	jsTruthy: true,
	renderLimit: 1_000,
	memoryLimit: 1_000_000,
});

/** The variables a template may use. */
export type TemplateVariables = {
	protocol: { id: string; slug: string; title: string; date: string };
	type: { name: string };
	access: "public" | "internal";
	recipient: { address: string; locale: string };
	/** The protocol's public text: the agenda of an invitation. Rule mails only. */
	agenda?: string;
};

/** Renders one template text with the variables of a mail. */
export function renderTemplate(
	source: string,
	variables: TemplateVariables,
): Promise<string> {
	return engine.parseAndRender(source, variables);
}

/** The values a template is tried with: those of a publication, and for a rule mail the agenda as well. */
const PUBLICATION_SAMPLE: TemplateVariables = {
	protocol: {
		id: "00000000-0000-0000-0000-000000000000",
		slug: "2026-01-05-board",
		title: "Board",
		date: "2026-01-05",
	},
	type: { name: "Board" },
	access: "public",
	recipient: { address: "ada@example.org", locale: DEFAULT_LOCALE },
};
export const SAMPLES = {
	publication: PUBLICATION_SAMPLE,
	rule: { ...PUBLICATION_SAMPLE, agenda: "# Welcome\n\n# Budget" },
};

/** One text of a template that cannot be rendered, with the engine's message (English, with line and column). */
export type TemplateProblem = {
	language: string;
	field: "subject" | "body";
	message: string;
};

/**
 * The texts that cannot be rendered: each is parsed and rendered once with sample values, which finds syntax
 * errors, unknown tags and filters, includes, and loops above the limits. An unknown variable is no error: it is empty.
 */
export function templateProblems(
	templates: TemplateSettings,
	sample: TemplateVariables,
): TemplateProblem[] {
	const problems: TemplateProblem[] = [];
	for (const [language, template] of Object.entries(templates)) {
		for (const field of ["subject", "body"] as const) {
			try {
				engine.parseAndRenderSync(template[field], sample);
			} catch (error) {
				problems.push({ language, field, message: (error as Error).message });
			}
		}
	}
	return problems;
}

setTemplateCheck(
	(templates) => templateProblems(templates, SAMPLES.rule).length === 0,
);

/** A complete template: a subject and a body, both filled. */
export type Template = { locale: string; subject: string; body: string };

/** The templates as the settings hold them, by language; each field possibly empty. */
export type TemplateSettings = Readonly<
	Record<string, { subject: string; body: string }>
>;

/** The language and those it belongs to, the closest first: `pt-BR`, `pt`. */
function withParents(locale: string): string[] {
	const parts = locale.split("-");
	return parts.map((_, index) =>
		parts.slice(0, parts.length - index).join("-"),
	);
}

/**
 * The template of a recipient: the one in the recipient's language, or in the language it belongs to, when it is
 * complete; otherwise the default language's, and then the first complete one. `undefined` when no language has a
 * complete one.
 */
export function pickTemplate(
	templates: TemplateSettings,
	locale: string,
): Template | undefined {
	const complete = Object.keys(templates)
		.sort()
		.filter((language) => {
			const { subject, body } = templates[language]!;
			return subject !== "" && body !== "";
		});
	const language =
		[...withParents(locale), DEFAULT_LOCALE].find((candidate) =>
			complete.includes(candidate),
		) ?? complete[0];
	return language === undefined
		? undefined
		: { locale: language, ...templates[language]! };
}
