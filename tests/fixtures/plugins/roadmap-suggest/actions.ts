import * as v from "valibot";

/** What the editor asks the server for. */
export const declared = {
	summary: {
		input: v.object({ protocolId: v.string() }),
		/** Absent without a transcript or a service. */
		output: v.object({ text: v.optional(v.string()) }),
	},
};
