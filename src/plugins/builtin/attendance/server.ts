import { defineServer } from "@tingbok/plugin-sdk";
import {
	exportsOf,
	type People,
	rebuildProtocol,
	forgetProtocol,
} from "./service.ts";
import type { AttendanceExports } from "./types.ts";

export default defineServer({
	actions: {},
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

		const exported: AttendanceExports = exportsOf(() => ctx.db, people);
		return exported;
	},
});
