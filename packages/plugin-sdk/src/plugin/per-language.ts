/*
 * A setting that holds one value per language, such as a mail template. The generated form shows its value once for
 * each language of the instance (ADR 0037), so a plugin does not name the languages in its manifest.
 */
import * as v from "valibot";
import { canonicalLocale } from "../i18n/locales.ts";

/**
 * A setting with one value per language: a record from the language (a canonical BCP 47 tag such as `de` or `pt-BR`)
 * to a text or an object of settings. A language without a value has no entry. The form shows the value for every
 * language of the instance (`ctx.languages()`), and keeps what is stored for a language that is not there now.
 */
export function perLanguage<
	const S extends v.GenericSchema<unknown, string | object>,
>(value: S) {
	return v.pipe(
		v.record(
			v.pipe(
				v.string(),
				v.check(
					(tag) => canonicalLocale(tag) === tag,
					"Not a canonical language tag",
				),
			),
			value,
		),
		v.metadata({ perLanguage: true }),
	);
}
