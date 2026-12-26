/*
 * The Liquid templates of the mail subjects and bodies. The engine has no file system (an `include` or a
 * `render` tag finds nothing), and each render is limited in time and memory, so a template an administrator
 * wrote cannot stall a publication. The output is plain text: it is never interpreted as HTML.
 */
import { Liquid } from "liquidjs";
import { setTemplateCheck } from "./template-check.ts";
import { DEFAULT_LOCALE, TEMPLATE_LOCALES } from "./types.ts";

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
	language: (typeof TEMPLATE_LOCALES)[number];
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
	for (const language of TEMPLATE_LOCALES) {
		for (const field of ["subject", "body"] as const) {
			try {
				engine.parseAndRenderSync(templates[language]?.[field] ?? "", sample);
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

/** The template as the settings hold it: each language optional, each field possibly empty. */
export type TemplateSettings = Partial<
	Record<(typeof TEMPLATE_LOCALES)[number], { subject: string; body: string }>
>;

/**
 * The template of a recipient: the one in the recipient's language when it is complete; otherwise the first
 * complete one, the default language's before the others. `undefined` when no language has a complete one.
 */
export function pickTemplate(
	templates: TemplateSettings,
	locale: string,
): Template | undefined {
	const complete = (language: string): Template | undefined => {
		const candidate = templates[language as keyof TemplateSettings];
		return candidate !== undefined &&
			candidate.subject !== "" &&
			candidate.body !== ""
			? { locale: language, subject: candidate.subject, body: candidate.body }
			: undefined;
	};
	const fallbacks = [
		DEFAULT_LOCALE,
		...TEMPLATE_LOCALES.filter((language) => language !== DEFAULT_LOCALE),
	];
	const own = TEMPLATE_LOCALES.find((language) => language === locale);
	return (
		(own === undefined ? undefined : complete(own)) ??
		fallbacks.map(complete).find((found) => found !== undefined)
	);
}
