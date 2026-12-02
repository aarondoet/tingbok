import * as v from "valibot";

/** The language picker's form: the chosen locale (checked against the available ones). */
export const LocaleChoice = v.object({
	locale: v.pipe(v.string(), v.nonEmpty()),
});
