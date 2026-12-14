/*
 * The Liquid templates of the mail subjects and bodies. The engine has no file system (an `include` or a
 * `render` tag finds nothing), and each render is limited in time and memory, so a template an administrator
 * wrote cannot stall a publication. The output is plain text: it is never interpreted as HTML.
 */
import { Liquid } from "liquidjs";
import { DEFAULT_LOCALE, TEMPLATE_LOCALES } from "./types.ts";

const engine = new Liquid({
	strictFilters: true,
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
};

/** Renders one template text with the variables of a mail. */
export function renderTemplate(
	source: string,
	variables: TemplateVariables,
): Promise<string> {
	return engine.parseAndRender(source, variables);
}

/** A complete template: a subject and a body, both filled. */
export type Template = { locale: string; subject: string; body: string };

/** The template as the settings hold it: each language optional, each field possibly empty. */
export type TemplateSettings = Partial<
	Record<(typeof TEMPLATE_LOCALES)[number], { subject: string; body: string }>
>;

/**
 * The template of a recipient: the one in the recipient's language when it is complete, otherwise the
 * default language's. `undefined` when the default language's template is not complete either.
 */
export function pickTemplate(
	templates: TemplateSettings,
	locale: string,
): Template | undefined {
	const complete = (
		language: string,
		candidate: { subject: string; body: string } | undefined,
	): Template | undefined =>
		candidate !== undefined && candidate.subject !== "" && candidate.body !== ""
			? { locale: language, subject: candidate.subject, body: candidate.body }
			: undefined;
	const own = TEMPLATE_LOCALES.find((language) => language === locale);
	if (own !== undefined) {
		const found = complete(own, templates[own]);
		if (found !== undefined) return found;
	}
	return complete(DEFAULT_LOCALE, templates[DEFAULT_LOCALE]);
}
