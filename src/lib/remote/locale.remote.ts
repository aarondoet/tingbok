import { invalid } from "@sveltejs/kit";
import { form, getRequestEvent } from "$app/server";
import { m } from "#lib/i18n/generated/messages.js";
import { chooseLocale } from "#lib/server/i18n.ts";
import { LocaleChoice } from "./locale.schema.ts";

/**
 * Sets the language (the language picker; works as a plain form post without JavaScript).
 * Anyone may choose a language, so there is no permission to check yet; the permission check
 * (with a public rule) is added with the remote-function infrastructure.
 */
export const setLocale = form(LocaleChoice, ({ locale }, issue) => {
	if (!chooseLocale(locale, getRequestEvent())) {
		invalid(issue.locale(m.language_picker_unavailable()));
	}
});
