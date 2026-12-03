import { invalid } from "@sveltejs/kit";
import { m } from "#lib/i18n/generated/messages.js";
import { chooseLocale } from "#lib/server/i18n.ts";
import { remoteForm } from "#lib/server/remote-functions.ts";
import { LocaleChoice } from "./locale.schema.ts";

/**
 * Sets the language (the language picker; works as a plain form post without JavaScript). Anyone
 * may choose a language (`core:locale.choose`, anonymous visitors included).
 */
export const setLocale = remoteForm(
	LocaleChoice,
	{ permission: "core:locale.choose", write: false },
	({ locale }, { event }, issue) => {
		if (!chooseLocale(locale, event)) {
			invalid(issue.locale(m.language_picker_unavailable()));
		}
	},
);
