import { defineServer } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import {
	headcount,
	withGuest,
	withGuestId,
	withPresence,
	withTimes,
} from "./model.ts";
import { CLOCK_TIME, PERSON_ID } from "./schema.ts";
import {
	exportsOf,
	forgetProtocol,
	type People,
	rebuildProtocol,
	sourceEntries,
	statisticsOf,
} from "./service.ts";
import type { AttendanceExports } from "./types.ts";
import manifest from "./manifest.ts";

const clock = v.pipe(v.string(), v.regex(CLOCK_TIME));
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const kind = v.picklist(["member", "guest", "contact"]);
const personId = v.pipe(v.string(), v.regex(PERSON_ID));
const changed = v.object({ changed: v.boolean() });

const entryView = v.object({
	personId: v.string(),
	displayName: v.string(),
	kind,
	from: v.optional(v.string()),
	until: v.optional(v.string()),
	role: v.optional(v.string()),
});

const declared = {
	// The actions that change a protocol check `core:protocol.edit` for the protocol they name; the write
	// checks the user again with their current groups, and refuses a published protocol.
	setPresent: {
		input: v.object({
			protocolId: v.string(),
			personId,
			present: v.boolean(),
		}),
		output: changed,
	},
	setTimes: {
		input: v.object({
			protocolId: v.string(),
			personId,
			// Absent leaves a time as it is, `null` clears it, a clock sets it.
			from: v.optional(v.nullable(clock)),
			until: v.optional(v.nullable(clock)),
		}),
		output: changed,
	},
	addGuest: {
		input: v.object({
			protocolId: v.string(),
			name: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(100)),
			note: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(500))),
		}),
		output: v.object({ personId: v.string(), changed: v.boolean() }),
	},
	// The read checks `core:protocol.read-internal`: the attendees are part of the protocol's text.
	listAttendance: {
		input: v.object({ protocolId: v.string() }),
		output: v.object({
			entries: v.array(entryView),
			expected: v.array(
				v.object({
					personId: v.string(),
					displayName: v.string(),
					kind,
					present: v.boolean(),
				}),
			),
		}),
	},
	// The meeting types the caller may read internally: the policy decides per type (`ctx.types`).
	types: {
		input: v.object({}),
		output: v.array(
			v.object({ id: v.string(), name: v.string(), shortName: v.string() }),
		),
	},
	// The statistics check `core:protocol.read-internal` on the meeting type they name.
	statistics: {
		input: v.object({
			meetingType: v.string(),
			from: v.optional(v.pipe(v.string(), v.regex(DATE))),
			to: v.optional(v.pipe(v.string(), v.regex(DATE))),
		}),
		output: v.object({
			protocols: v.number(),
			people: v.array(
				v.object({
					personId: v.string(),
					displayName: v.string(),
					kind,
					attended: v.number(),
					rate: v.number(),
					firstAppearance: v.string(),
				}),
			),
		}),
	},
};

export default defineServer({
	manifest,
	actions: declared,
	setup: (ctx) => {
		// The people plugin is a required dependency: it runs whenever this plugin does.
		const required = () => {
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
		const readTree = (protocolId: string) =>
			ctx.protocols.readTree(protocolId, { version: "internal" });

		// The ID pass asks for a guest entry without an id: the people registry creates the guest.
		// The rows follow the document after every index run; a deleted protocol keeps none.
		ctx.hooks.after("document.indexed", async ({ protocolId }) =>
			rebuildProtocol({ db: () => ctx.db, people, readTree }, protocolId),
		);
		ctx.hooks.after("protocol.delete", async ({ protocolId }) =>
			forgetProtocol(() => ctx.db, protocolId),
		);

		// The attendees of the protocol rank first among the mention suggestions (tier `protocol`).
		ctx.hooks.collect("mention.suggest", async ({ protocolId, query }) => {
			const needle = query.trim().toLowerCase();
			const entries = await sourceEntries(readTree, people, protocolId);
			return entries
				.filter(
					(entry) =>
						needle === "" || entry.displayName.toLowerCase().includes(needle),
				)
				.map((entry) => ({
					tier: "protocol" as const,
					kind: "person",
					id: entry.personId,
					label: entry.displayName,
					pluginId: ctx.id,
				}));
		});

		// The expected members of a meeting type: the active members of its people group, if one is set.
		const expectedOf = async (typeId: string) => {
			const { expectedGroup } = await ctx.settings.type(typeId).get();
			return typeof expectedGroup === "string" && expectedGroup !== ""
				? required().listPeople({ groupId: expectedGroup })
				: [];
		};

		ctx.actions.define("setPresent", {
			...declared.setPresent,
			permission: "core:protocol.edit",
			protocol: "protocolId",
			handler: async (input, { actor }) => {
				// Only a person of the registry can be on the list: an unknown id is refused, not stored.
				if (
					(await people.getPerson({ personId: input.personId })) === undefined
				) {
					throw new Error(`No person ${input.personId} in the people registry`);
				}
				return ctx.protocols.editFrontMatter({
					protocolId: input.protocolId,
					key: "attendees",
					change: (current) =>
						withPresence(current, input.personId, input.present),
					actor,
				});
			},
		});

		ctx.actions.define("setTimes", {
			...declared.setTimes,
			permission: "core:protocol.edit",
			protocol: "protocolId",
			handler: (input, { actor }) =>
				ctx.protocols.editFrontMatter({
					protocolId: input.protocolId,
					key: "attendees",
					change: (current) =>
						withTimes(current, input.personId, {
							...(input.from !== undefined ? { from: input.from } : {}),
							...(input.until !== undefined ? { until: input.until } : {}),
						}),
					actor,
				}),
		});

		// A guest is written without its id first, so a refusal happens before the person exists; the id
		// follows in a second write. An id-less entry left by a failure is completed by the ID pass.
		ctx.actions.define("addGuest", {
			...declared.addGuest,
			permission: "core:protocol.edit",
			protocol: "protocolId",
			handler: async (input, { actor }) => {
				const placed = await ctx.protocols.editFrontMatter({
					protocolId: input.protocolId,
					key: "attendees",
					change: (current) => withGuest(current, input.name),
					actor,
				});
				const guest = await people.createGuest({
					displayName: input.name,
					...(input.note ? { note: input.note } : {}),
				});
				await ctx.protocols.editFrontMatter({
					protocolId: input.protocolId,
					key: "attendees",
					change: (current) => withGuestId(current, input.name, guest.personId),
					actor,
				});
				return { personId: guest.personId, changed: placed.changed };
			},
		});

		ctx.actions.define("listAttendance", {
			...declared.listAttendance,
			permission: "core:protocol.read-internal",
			protocol: "protocolId",
			handler: async (input) => {
				const protocol = await ctx.protocols.get(input.protocolId);
				const entries = await sourceEntries(readTree, people, input.protocolId);
				const expected =
					protocol === undefined ? [] : await expectedOf(protocol.typeId);
				return {
					entries: entries.map(
						({
							personId: id,
							displayName,
							kind: personKind,
							from,
							until,
							role,
						}) => ({
							personId: id,
							displayName,
							kind: personKind,
							...(from === undefined ? {} : { from }),
							...(until === undefined ? {} : { until }),
							...(role === undefined ? {} : { role }),
						}),
					),
					expected: expected.map((member) => ({
						personId: member.personId,
						displayName: member.displayName,
						kind: member.kind,
						present: entries.some(
							(entry) => entry.personId === member.personId,
						),
					})),
				};
			},
		});

		ctx.actions.define("types", {
			...declared.types,
			permission: "builtin:attendance.statistics",
			handler: (_input, { actor }) => ctx.types.readableBy(actor),
		});

		ctx.actions.define("statistics", {
			...declared.statistics,
			permission: "core:protocol.read-internal",
			meetingType: "meetingType",
			// The handler reads through the transaction it is given: the plugin pool has two connections, and
			// a query on it would wait for one the other calls hold.
			handler: (input, { db }) =>
				statisticsOf(
					{
						db: () => db,
						people,
						protocol: async (protocolId) => {
							const protocol = await ctx.protocols.get(protocolId);
							return protocol === undefined
								? undefined
								: {
										typeId: protocol.typeId,
										date: String(protocol.date).slice(0, 10),
									};
						},
					},
					input.meetingType,
					{
						...(input.from === undefined ? {} : { from: input.from }),
						...(input.to === undefined ? {} : { to: input.to }),
					},
				),
		});

		const exported: AttendanceExports = {
			...exportsOf(() => ctx.db, people),
			headcountNow: async (protocolId) =>
				headcount(await sourceEntries(readTree, people, protocolId)),
			// Guests and contacts of the group do not count, as in `headcount().members`.
			expectedMembers: async (typeId) => {
				const expected = await expectedOf(typeId);
				const count = expected.filter(
					(person) => person.kind === "member",
				).length;
				return count === 0 ? undefined : count;
			},
		};
		return exported;
	},
});
