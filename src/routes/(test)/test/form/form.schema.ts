import * as v from "valibot";

/** Test-only: the controls' example form, one field per kind of control. */
export const ExampleForm = v.object({
	title: v.pipe(
		v.string(),
		v.trim(),
		v.nonEmpty("Enter a title."),
		v.maxLength(40, "At most 40 characters."),
	),
	email: v.pipe(v.string(), v.email("Enter a valid email address.")),
	notes: v.optional(v.string()),
	kind: v.picklist(["board", "plenary"], "Choose a meeting type."),
	// Unchosen radios send nothing: the empty default fails the picklist with its message.
	status: v.pipe(
		v.optional(v.string(), ""),
		v.picklist(["open", "done"], "Choose a status."),
	),
	person: v.pipe(v.string(), v.nonEmpty("Choose a person.")),
	notify: v.optional(v.boolean(), false),
	public: v.optional(v.boolean(), false),
});
