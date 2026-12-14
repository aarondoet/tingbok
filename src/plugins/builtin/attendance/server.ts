import { defineServer } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import { PERSON_ID } from "./schema.ts";
import { withPresence } from "./model.ts";
import {
	exportsOf,
	type People,
	rebuildProtocol,
	forgetProtocol,
} from "./service.ts";
import type { AttendanceExports } from "./types.ts";

const declared = {
	// Ticks one person present or absent in a protocol. The host checks `core:protocol.edit` for the
	// protocol named in the input; the write checks the user again with their groups.
	setPresent: {
		input: v.object({
			protocolId: v.pipe(v.string(), v.minLength(1)),
			personId: v.pipe(v.string(), v.regex(PERSON_ID)),
			present: v.boolean(),
		}),
		output: v.object({ changed: v.boolean() }),
	},
};

export default defineServer({
	actions: declared,
	setup: (ctx) => {
		// The people plugin is a required dependency: it runs whenever this plugin does.
		const required = (): People => {
			const people = ctx.plugins.get("builtin:people");
			if (people === undefined)
				throw new Error("builtin:people is not running");
			return people;
		};
		const people: People = {
			getPerson: (ref) => required().getPerson(ref),
			resolveHandle: (handle) => required().resolveHandle(handle),
			createGuest: (input) => required().createGuest(input),
		};

		// The ID pass asks for a guest entry without an id: the people registry creates the guest.
		ctx.identity.assign(async (request) => {
			if (request.kind !== "entry" || request.key !== "attendees")
				return undefined;
			const guest = request.entry?.guest;
			if (typeof guest !== "string" || request.entry?.id !== undefined)
				return undefined;
			return (await people.createGuest({ displayName: guest })).personId;
		});

		// The rows follow the document after every index run; a deleted protocol keeps none.
		ctx.hooks.after("document.indexed", async ({ protocolId }) =>
			rebuildProtocol(
				{
					db: () => ctx.db,
					people,
					readTree: (id) => ctx.protocols.readTree(id, { version: "internal" }),
				},
				protocolId,
			),
		);
		ctx.hooks.after("protocol.delete", async ({ protocolId }) =>
			forgetProtocol(() => ctx.db, protocolId),
		);

		ctx.actions.define("setPresent", {
			...declared.setPresent,
			permission: "core:protocol.edit",
			protocol: "protocolId",
			handler: (input, { actor }) =>
				ctx.protocols.editFrontMatter(
					input.protocolId,
					"attendees",
					(current) => withPresence(current, input.personId, input.present),
					actor,
				),
		});

		const exported: AttendanceExports = exportsOf(() => ctx.db, people);
		return exported;
	},
});
