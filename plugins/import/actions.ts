/* The actions of the plugin: what its page sends and gets. */
import * as v from "valibot";
import { readDate } from "./dates.ts";

/** The most protocols of one import. */
export const PROTOCOLS_MAX = 2000;
/** The most people of one import that need a number here. */
export const PEOPLE_MAX = 2000;
/** The longest text of a protocol in bytes: a request holds 512 KiB by default, and it grows by a third on its way. */
export const TEXT_MAX = 350_000;
/** The largest attachment the upload takes; the limits of the instance come on top. */
export const ATTACHMENT_MAX = 200 * 1024 * 1024;

/** Where the page sends the attachments. */
export const ATTACHMENTS_PATH = "/api/v1/plugins/tingbok/import/attachments";

export const STATES = ["planned", "in-progress", "draft"] as const;
/** The state an imported protocol ends in. None is published. */
export type TargetState = (typeof STATES)[number];

/** Names a protocol in the files: `protocol:<its id there>` or `file:<SHA-256 of the text>`. */
export const sourceKey = v.pipe(
	v.string(),
	v.regex(/^(?:protocol:[0-9a-f-]{36}|file:[0-9a-f]{64})$/),
);
const keys = v.pipe(v.array(sourceKey), v.maxLength(PROTOCOLS_MAX));
const batchId = v.pipe(v.string(), v.uuid());
const personId = v.pipe(v.string(), v.regex(/^P-\d+$/));
const text = v.pipe(v.string(), v.maxLength(TEXT_MAX));

const typeInfo = v.object({
	id: v.string(),
	name: v.string(),
	shortName: v.string(),
});
const personInfo = v.object({
	personId: v.string(),
	handle: v.optional(v.string()),
	name: v.string(),
});

export const declared = {
	/** What this instance knows of the files that were chosen. Changes nothing. */
	compare: {
		input: v.object({
			keys,
			handles: v.pipe(v.array(v.string()), v.maxLength(PEOPLE_MAX)),
		}),
		output: v.object({
			/** The meeting types the user may create protocols of. */
			types: v.array(typeInfo),
			/** The protocols an earlier import made, and those that are on this instance themselves. */
			known: v.array(
				v.object({
					key: v.string(),
					path: v.string(),
					/** `unfinished`: the import stopped in the middle, and goes on from there. */
					as: v.picklist(["imported", "unfinished", "original"]),
				}),
			),
			/** The people who have these handles here. */
			people: v.array(personInfo),
		}),
	},
	/** Begins an import, or goes on with the one that has some of these protocols, and settles who the people are. */
	begin: {
		input: v.object({
			keys,
			people: v.pipe(
				v.array(
					v.object({
						/** The number in the files. */
						source: personId,
						/** Who that is here, or the name of a guest to add. */
						is: v.union([
							v.object({ personId }),
							v.object({
								guest: v.pipe(
									v.string(),
									v.trim(),
									v.minLength(1),
									v.maxLength(200),
								),
							}),
						]),
					}),
				),
				v.maxLength(PEOPLE_MAX),
			),
		}),
		output: v.object({ batchId: v.string() }),
	},
	/** Creates a planned protocol without its text, and gives the items of the text their numbers. */
	create: {
		input: v.object({
			batchId,
			key: sourceKey,
			typeId: v.pipe(v.string(), v.uuid()),
			date: v.pipe(
				v.string(),
				v.check((date) => readDate(date) !== undefined),
			),
			text,
		}),
		output: v.object({ path: v.string() }),
	},
	/** Writes the text, once every protocol of the import has its numbers. */
	write: {
		input: v.object({ key: sourceKey, text }),
		/** The numbers of the people it had to leave out. */
		output: v.object({ leftOut: v.array(v.string()) }),
	},
	/** Ends the import of a protocol: moves it to its state. */
	finish: {
		input: v.object({ key: sourceKey, to: v.picklist(STATES) }),
		output: v.object({}),
	},
};
