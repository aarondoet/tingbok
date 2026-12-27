import * as v from "valibot";

/** What the pages of this plugin can ask the server for. */
export const declared = {
	save: {
		input: v.object({ note: v.pipe(v.string(), v.minLength(1)) }),
		output: v.object({ note: v.string() }),
	},
	waiting: {
		input: v.object({}),
		output: v.object({ messages: v.number() }),
	},
};
