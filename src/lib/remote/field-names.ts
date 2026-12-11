/**
 * The name of a field of a remote form, from its path. SvelteKit names every field the form's
 * `as()` gives with the form's id after its path (`access.public[]/<id>`); a field named any other
 * way fails when the form is sent. The components that build a form's inputs take this function
 * (`named`) and use it for every name; without one, a name is the path.
 */
export type FieldNamer = (path: string) => string;

/**
 * The namer of a remote form, from one of its fields: `field` is `fields.<name>` and `name` is that
 * field's path. The suffix SvelteKit appends is read from the field's own name.
 */
export function namerOf(
	name: string,
	field: { as: (type: "text") => { name: string } },
): FieldNamer {
	const suffix = field.as("text").name.slice(name.length);
	return (path) => path + suffix;
}
