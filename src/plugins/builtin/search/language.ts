/*
 * The text-search configurations a meeting type can choose, and the default. Stemming is the only thing
 * they change: `german` and `english` stem their words, `simple` only lower-cases them.
 */
import * as v from "valibot";

export const LANGUAGES = ["german", "english", "simple"] as const;
export type SearchLanguage = (typeof LANGUAGES)[number];

export const languageSchema = v.picklist(LANGUAGES);

/** The language of an instance whose settings say nothing: the default locale's, `en`. */
export const DEFAULT_LANGUAGE: SearchLanguage = "english";
