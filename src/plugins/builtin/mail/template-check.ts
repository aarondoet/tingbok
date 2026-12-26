/*
 * The place where the template engine (`templates.ts`) puts its check of a rule mail's templates, for the config
 * schema in the manifest. Browsers load every manifest, and must not load the engine with it: there, and only
 * there, nothing is put here and every template passes. The server checks the config whenever a rule is saved or run.
 */
import type { TemplateSettings } from "./templates.ts";

type Check = (templates: TemplateSettings) => boolean;

let check: Check = () => true;

/** Sets the check. Called once, when the engine's module loads. */
export function setTemplateCheck(own: Check): void {
	check = own;
}

/** Whether every text of the templates can be rendered, as far as this side can tell. */
export function canRender(templates: TemplateSettings): boolean {
	return check(templates);
}
