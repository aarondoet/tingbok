import * as v from "valibot";

/** What the page of this plugin can ask the server for. */
export const declared = {
	/** The meeting types the user may import into. */
	targets: {
		input: v.object({}),
		output: v.array(v.object({ id: v.string(), name: v.string() })),
	},
};
