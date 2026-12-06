import * as v from "valibot";
import { m } from "#lib/i18n/generated/messages.js";
import { canonicalLocale } from "#lib/i18n/locales.ts";

/** The language picker's form: a canonical BCP 47 tag, checked for availability on the server. */
export const LocaleChoice = v.object({
	locale: v.pipe(
		v.string(),
		v.check(
			(locale) => canonicalLocale(locale) === locale,
			() => m.language_picker_unavailable(),
		),
	),
});
