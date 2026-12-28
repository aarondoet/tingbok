/*
 * A todo as the pages of this plugin get it. It is part of the public types (`types.ts`), so this file imports
 * nothing of the server.
 */
import * as v from "valibot";
import { STATUSES } from "./block.ts";

export const status = v.picklist(STATUSES);

export const assignee = v.object({
	handle: v.string(),
	name: v.string(),
	kind: v.picklist(["person", "people-group", "unknown"]),
	archived: v.boolean(),
});

/** A todo as one reader sees it. */
export const todoView = v.object({
	id: v.string(),
	typeId: v.string(),
	typeName: v.string(),
	status,
	start: v.optional(v.string()),
	due: v.optional(v.string()),
	since: v.optional(v.string()),
	assignees: v.array(assignee),
	waiting: v.optional(v.string()),
	tags: v.array(v.string()),
	body: v.string(),
	draft: v.boolean(),
	createdOn: v.string(),
	/** In how many protocols the reader sees it. */
	protocols: v.number(),
	/** How it is the reader's own, on "My todos". */
	mine: v.optional(
		v.object({ direct: v.boolean(), groups: v.array(v.string()) }),
	),
	/** What the reader may change about it here; absent where nothing can be changed. */
	may: v.optional(v.object({ status: v.boolean(), edit: v.boolean() })),
});

export type TodoDto = v.InferOutput<typeof todoView>;
