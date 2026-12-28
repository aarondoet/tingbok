/*
 * A setting that holds one value per language, such as a mail template. The generated form shows its value once for
 * each language of the instance (ADR 0037), so a plugin does not name the languages in its manifest.
 */
import * as v from "valibot";
import { canonicalLocale } from "../i18n/locales.ts";

/** The schema of `perLanguage`, written out because the declarations of the package cannot name what Valibot infers. */
export type PerLanguageSchema<
	S extends v.GenericSchema<unknown, string | object>,
> = v.SchemaWithPipe<
	readonly [
		v.RecordSchema<
			v.SchemaWithPipe<
				readonly [
					v.StringSchema<undefined>,
					v.CheckAction<string, "Not a canonical language tag">,
				]
			>,
			S,
			undefined
		>,
		v.MetadataAction<
			Record<string, v.InferOutput<S>>,
			{ readonly perLanguage: true }
		>,
	]
>;

/**
 * A setting with one value per language: a record from the language (a canonical BCP 47 tag such as `de` or `pt-BR`)
 * to a text or an object of settings. A language without a value has no entry. The form shows the value for every
 * language of the instance (`ctx.languages()`), and keeps what is stored for a language that is not there now.
 */
export function perLanguage<
	const S extends v.GenericSchema<unknown, string | object>,
>(value: S): PerLanguageSchema<S> {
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
