import {
	defineServer,
	type PluginDb,
	type ProtocolSummary,
} from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import * as v from "valibot";
import {
	type GroupWeight,
	headcount,
	liveTime,
	type PresentEntry,
	quorumOfSetting,
	quorumState,
	type Voter,
	withGuest,
	withGuestId,
	withPresence,
	withTimes,
} from "./model.ts";
import { registerDatasets } from "./datasets.ts";
import {
	createRights,
	type Electorate,
	type Meeting,
	peopleOf,
	type Vote,
} from "./rights.ts";
import { CLOCK_TIME, PERSON_ID } from "./schema.ts";
import {
	entriesOf,
	exportsOf,
	forgetProtocol,
	type People,
	rebuildProtocol,
	sourceEntries,
	statisticsOf,
	storeQuorum,
} from "./service.ts";
import type { AttendanceExports } from "./types.ts";
import manifest from "./manifest.ts";
import { typeSettings } from "./settings.ts";
import { formOf, PROBLEMS, settingsOfForm, typeForm } from "./type-form.ts";

/** The section of the meeting type form is for those who manage the type. */
const PERMISSION_TYPE = "core:meeting-type.manage";

const clock = v.pipe(v.string(), v.regex(CLOCK_TIME));
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const kind = v.picklist(["member", "guest", "contact"]);
const personId = v.pipe(v.string(), v.regex(PERSON_ID));
const changed = v.object({ changed: v.boolean() });
const fraction = v.object({
	num: v.number(),
	den: v.number(),
	strict: v.optional(v.boolean()),
});
const countView = v.object({
	members: v.number(),
	weight: v.number(),
	represented: v.number(),
	guests: v.number(),
});

/** A member who may not vote, or somebody else who may, because a plugin says so; `reason` in the reader's language. */
const voteView = v.object({
	eligible: v.boolean(),
	reason: v.optional(v.string()),
});

const entryView = v.object({
	personId: v.string(),
	displayName: v.string(),
	kind,
	from: v.optional(v.string()),
	until: v.optional(v.string()),
	role: v.optional(v.string()),
	weight: v.optional(v.number()),
	vote: v.optional(voteView),
	proxyFor: v.optional(
		v.array(
			v.object({
				personId: v.string(),
				displayName: v.string(),
				vote: v.optional(voteView),
			}),
		),
	),
});

const declared = {
	// The plugin's section of the meeting type form.
	typeSettings: {
		input: v.object({ typeId: v.string() }),
		output: typeForm,
	},
	saveTypeSettings: {
		input: v.object({ typeId: v.string(), ...typeForm.entries }),
		/** The field nothing was saved for. */
		output: v.object({ problem: v.optional(v.picklist(PROBLEMS)) }),
	},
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
	// The read checks `core:protocol.read-internal`: the attendees are part of the protocol's text. `now` is
	// the wall-clock time in the protocol's zone on the meeting's day, for the live counts.
	listAttendance: {
		input: v.object({ protocolId: v.string() }),
		output: v.object({
			now: v.optional(v.string()),
			entries: v.array(entryView),
			expected: v.array(
				v.object({
					personId: v.string(),
					displayName: v.string(),
					kind,
					present: v.boolean(),
					vote: v.optional(voteView),
					/** Their answer to the invitation; absent when they were not invited. */
					invitation: v.optional(
						v.picklist(["accepted", "declined", "tentative", "none"]),
					),
				}),
			),
		}),
	},
	// The counts of the current text at a time (the whole meeting without one) and the type's quorum, read
	// with `core:protocol.read-internal` like the list.
	count: {
		input: v.object({ protocolId: v.string(), time: v.optional(clock) }),
		output: v.object({
			count: countView,
			all: v.object({
				members: v.optional(v.number()),
				weight: v.optional(v.number()),
			}),
			quorum: v.optional(
				v.object({
					min: v.optional(v.number()),
					fraction: v.optional(fraction),
					weighted: v.optional(v.boolean()),
				}),
			),
			state: v.optional(
				v.object({
					status: v.picklist(["met", "not-met", "unknown"]),
					heads: v.optional(v.number()),
					weight: v.optional(v.number()),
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
		registerDatasets(ctx.datasets, {
			protocol: (protocolId) => ctx.protocols.get(protocolId),
			timeZone: () => ctx.time.getTimezone(),
			access: ctx.access,
		});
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

		const rights = createRights(ctx);
		const changedEvent = ctx.events.define(
			"attendance.changed",
			v.object({ protocolId: v.string(), personIds: v.array(v.string()) }),
		);
		const quorumEvent = ctx.events.define(
			"quorum.changed",
			v.object({
				protocolId: v.string(),
				typeId: v.string(),
				status: v.picklist(["met", "not-met", "unknown"]),
				time: v.optional(v.string()),
			}),
		);

		const expectedEvent = ctx.events.define(
			"expected.changed",
			v.object({ typeId: v.string() }),
		);

		// The ID pass asks for a guest entry without an id: the people registry creates the guest.
		// The rows follow the document after every index run; a deleted protocol keeps none.
		ctx.hooks.after("document.indexed", async ({ protocolId }) =>
			rebuildProtocol(
				{
					db: () => ctx.db,
					people,
					readTree,
					changed: async (tx, { personIds, entries }) => {
						await changedEvent.emit(tx, { protocolId, personIds });
						await tellQuorum(tx, protocolId, entries);
					},
				},
				protocolId,
			),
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

		const settingsOf = async (typeId: string) =>
			v.parse(typeSettings, await ctx.settings.type(typeId).get());
		const groupOf = async (typeId: string) => {
			const { expectedGroup } = await settingsOf(typeId);
			return expectedGroup === undefined || expectedGroup === ""
				? undefined
				: expectedGroup;
		};
		// The expected members of a meeting type: the active members of its people group, if one is set.
		const expectedOf = async (typeId: string) => {
			const group = await groupOf(typeId);
			return group === undefined
				? []
				: required().listPeople({ groupId: group });
		};
		// Tells the others when the people who are expected at a type's meetings may be others now.
		const tellExpected = async (concerns: (group: string) => boolean) => {
			for (const { id: typeId } of await ctx.types.readable()) {
				const group = await groupOf(typeId);
				if (group === undefined || !concerns(group)) continue;
				await ctx.db.transaction((tx) => expectedEvent.emit(tx, { typeId }));
			}
		};
		for (const point of [
			"builtin:people/people-group.changed",
			"builtin:people/people-group.archived",
			"builtin:people/membership.added",
			"builtin:people/membership.removed",
		] as const) {
			ctx.hooks.after(point, ({ groupId }) =>
				tellExpected((group) => group === groupId),
			);
		}
		for (const point of [
			"builtin:people/person.archived",
			"builtin:people/person.restored",
		] as const) {
			ctx.hooks.after(point, () => tellExpected(() => true));
		}
		ctx.hooks.after("settings.changed", async (change) => {
			if (
				change.pluginId !== ctx.id ||
				change.scope !== "meetingType" ||
				!change.changed.includes("expectedGroup")
			) {
				return;
			}
			await ctx.db.transaction((tx) =>
				expectedEvent.emit(tx, { typeId: change.scopeId! }),
			);
		});

		// The vote weights of the type's expected-members group; 1 for anyone it does not weigh.
		const weightsOf = async (
			typeId: string | undefined,
		): Promise<GroupWeight> => {
			const group = typeId === undefined ? undefined : await groupOf(typeId);
			const weights = new Map(
				group === undefined
					? []
					: (await required().memberWeights(group)).map(
							(entry) => [entry.personId, entry.weight] as const,
						),
			);
			return (personId) => weights.get(personId) ?? 1;
		};
		const typeOf = async (protocolId: string) =>
			(await ctx.protocols.get(protocolId))?.typeId;
		/** The meeting a protocol belongs to; undefined once it is deleted. */
		const meetingOf = async (
			protocolId: string,
		): Promise<Meeting | undefined> => {
			const typeId = await typeOf(protocolId);
			return typeId === undefined ? undefined : { protocolId, typeId };
		};
		// The members of the expected group and their weight; undefined while it has no members.
		const allOf = async (typeId: string) => {
			const members = (await expectedOf(typeId)).filter(
				(person) => person.kind === "member",
			);
			if (members.length === 0) return undefined;
			const weight = await weightsOf(typeId);
			return {
				members: members.length,
				weight: members.reduce(
					(sum, person) => sum + weight(person.personId),
					0,
				),
			};
		};
		const quorumFor = async (typeId: string) =>
			quorumOfSetting((await settingsOf(typeId)).quorum);
		/** What the votes reach among the given entries of a protocol. */
		const electoratesOf = async (
			meeting: Meeting | undefined,
			entries: readonly PresentEntry[],
			votes: readonly Vote[],
		): Promise<Electorate[]> => {
			const [expected, weight] = await Promise.all([
				meeting === undefined ? [] : expectedOf(meeting.typeId),
				weightsOf(meeting?.typeId),
			]);
			return rights.electorates(meeting, { entries, expected, weight }, votes);
		};
		const electorateOf = async (
			protocolId: string,
			entries: readonly PresentEntry[],
			time?: string,
		): Promise<Electorate> =>
			(
				await electoratesOf(await meetingOf(protocolId), entries, [{ time }])
			)[0]!;
		/** The wall-clock time in the protocol's zone on the meeting's day; undefined on any other day. */
		const timeNow = async (
			protocolId: string,
			protocol: Pick<ProtocolSummary, "typeId" | "date">,
		) =>
			liveTime(
				Temporal.PlainDate.from(protocol.date),
				Temporal.Now.instant(),
				await ctx.time.getTimezone({ protocolId, typeId: protocol.typeId }),
			);
		/** Tells other plugins when a change of the attendance makes the quorum met or unmet. */
		const tellQuorum = async (
			tx: PluginDb,
			protocolId: string,
			entries: readonly PresentEntry[],
		) => {
			const protocol = await ctx.protocols.get(protocolId);
			if (protocol === undefined) return;
			const { typeId } = protocol;
			const quorum = await quorumFor(typeId);
			if (quorum === undefined) return;
			const time = await timeNow(protocolId, protocol);
			const [now] = await electoratesOf({ protocolId, typeId }, entries, [
				{ time },
			]);
			const { status } = quorumState(quorum, now!.count, now!.all ?? {});
			if (!(await storeQuorum(tx, protocolId, status))) return;
			await quorumEvent.emit(tx, {
				protocolId,
				typeId,
				status,
				...(time === undefined ? {} : { time }),
			});
		};

		// -- Writing, for the panel and for other plugins ---------------------------------------------

		const writeList = (
			protocolId: string,
			change: (current: unknown) => unknown,
		) =>
			ctx.protocols.editFrontMatter({ protocolId, key: "attendees", change });
		const setPresent: AttendanceExports["setPresent"] = async ({
			protocolId,
			personId,
			present,
		}) => {
			// Only a person of the registry can be on the list: an unknown id is refused, not stored.
			if ((await people.getPerson({ personId })) === undefined) {
				throw new Error(`No person ${personId} in the people registry`);
			}
			return writeList(protocolId, (current) =>
				withPresence(current, personId, present),
			);
		};
		const setTimes: AttendanceExports["setTimes"] = ({
			protocolId,
			personId,
			...times
		}) =>
			writeList(protocolId, (current) => withTimes(current, personId, times));
		// A guest is written without its id first, so a refusal happens before the person exists; the id
		// follows in a second write. An id-less entry left by a failure is completed by the ID pass.
		const addGuest: AttendanceExports["addGuest"] = async ({
			protocolId,
			name,
			note,
		}) => {
			const placed = await writeList(protocolId, (current) =>
				withGuest(current, name),
			);
			// Whoever takes the minutes may name a guest, without managing the registry.
			const { personId } = await ctx.asSystem(() =>
				people.createGuest({ displayName: name, ...(note ? { note } : {}) }),
			);
			await writeList(protocolId, (current) =>
				withGuestId(current, name, personId),
			);
			return { personId, changed: placed.changed };
		};

		ctx.actions.define("typeSettings", {
			...declared.typeSettings,
			permission: PERMISSION_TYPE,
			meetingType: "typeId",
			handler: async ({ typeId }) => formOf(await settingsOf(typeId)),
		});

		ctx.actions.define("saveTypeSettings", {
			...declared.saveTypeSettings,
			permission: PERMISSION_TYPE,
			meetingType: "typeId",
			handler: async ({ typeId, ...form }, { db }) => {
				const { problem, settings } = settingsOfForm(form);
				if (problem !== undefined) return { problem };
				await ctx.settings.type(typeId).set(settings as never);
				await ctx.audit.write(db, {
					action: "type-settings.saved",
					subject: typeId,
				});
				return {};
			},
		});

		ctx.actions.define("setPresent", {
			...declared.setPresent,
			permission: "core:protocol.edit",
			protocol: "protocolId",
			handler: setPresent,
		});

		ctx.actions.define("setTimes", {
			...declared.setTimes,
			permission: "core:protocol.edit",
			protocol: "protocolId",
			handler: ({ protocolId, personId, from, until }) =>
				setTimes({
					protocolId,
					personId,
					...(from === undefined ? {} : { from }),
					...(until === undefined ? {} : { until }),
				}),
		});

		ctx.actions.define("addGuest", {
			...declared.addGuest,
			permission: "core:protocol.edit",
			protocol: "protocolId",
			handler: ({ protocolId, name, note }) =>
				addGuest({ protocolId, name, ...(note === undefined ? {} : { note }) }),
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
				const now =
					protocol === undefined
						? undefined
						: await timeNow(input.protocolId, protocol);
				// Only what holds for the whole meeting: an exclusion from one motion concerns that motion.
				const exceptions =
					protocol === undefined
						? undefined
						: await rights.exceptions(
								{ protocolId: input.protocolId, typeId: protocol.typeId },
								[...peopleOf(entries), ...expected],
							);
				// The meetings plugin reaches this one through the motions, so it is asked for only when it is needed.
				const replies = new Map(
					(
						(await ctx.plugins
							.get("builtin:meetings")
							?.repliesOf(input.protocolId)) ?? []
					).map(({ personId, reply }) => [personId, reply ?? "none"] as const),
				);
				const invitationOf = (personId: string) => {
					const invitation = replies.get(personId);
					return invitation === undefined ? {} : { invitation };
				};
				const voteOf = (personId: string) => {
					const vote = exceptions?.get(personId);
					if (vote === undefined) return {};
					const { eligible, reason } = vote;
					return {
						vote: {
							eligible,
							...(reason === undefined ? {} : { reason: String(reason({})) }),
						},
					};
				};
				return {
					...(now === undefined ? {} : { now }),
					entries: entries.map(
						({
							personId: id,
							displayName,
							kind: personKind,
							from,
							until,
							role,
							weight,
							proxyFor,
						}) => ({
							personId: id,
							displayName,
							kind: personKind,
							...(from === undefined ? {} : { from }),
							...(until === undefined ? {} : { until }),
							...(role === undefined ? {} : { role }),
							...(weight === undefined ? {} : { weight }),
							...voteOf(id),
							...(proxyFor === undefined
								? {}
								: {
										proxyFor: proxyFor.map(({ personId, displayName }) => ({
											personId,
											displayName,
											...voteOf(personId),
										})),
									}),
						}),
					),
					expected: expected.map((member) => ({
						personId: member.personId,
						displayName: member.displayName,
						kind: member.kind,
						present: entries.some(
							(entry) => entry.personId === member.personId,
						),
						...voteOf(member.personId),
						...invitationOf(member.personId),
					})),
				};
			},
		});

		ctx.actions.define("count", {
			...declared.count,
			permission: "core:protocol.read-internal",
			protocol: "protocolId",
			handler: async (input) => {
				const meeting = await meetingOf(input.protocolId);
				const entries = await sourceEntries(readTree, people, input.protocolId);
				const [reached] = await electoratesOf(meeting, entries, [
					{ time: input.time },
				]);
				const { count, all = {} } = reached!;
				const quorum =
					meeting === undefined ? undefined : await quorumFor(meeting.typeId);
				return {
					count,
					all,
					...(quorum === undefined
						? {}
						: { quorum, state: quorumState(quorum, count, all) }),
				};
			},
		});

		ctx.actions.define("types", {
			...declared.types,
			permission: "builtin:attendance.statistics",
			handler: () => ctx.types.readable(),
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

		// Who came is internal: for anybody else a protocol and a meeting type look as if nothing was recorded.
		const recorded = async (protocolId: string) =>
			(await ctx.access.canReadInternal(protocolId))
				? entriesOf(() => ctx.db, people, protocolId)
				: [];
		const written = async (protocolId: string) =>
			(await ctx.access.canReadInternal(protocolId))
				? sourceEntries(readTree, people, protocolId)
				: [];
		const readsType = async (typeId: string) =>
			(await ctx.types.readable()).some((type) => type.id === typeId);
		const voterOf = ({ personId, represented, ...voter }: Voter) => ({
			...voter,
			person: { personId },
			represented: represented.map((id) => ({ personId: id })),
		});
		const exported: AttendanceExports = {
			...exportsOf(recorded),
			headcount: async (protocolId, time) =>
				headcount(
					await rights.voting(
						await meetingOf(protocolId),
						await recorded(protocolId),
					),
					time,
				),
			countAt: async (protocolId, time) =>
				(await electorateOf(protocolId, await recorded(protocolId), time))
					.count,
			countNow: async (protocolId, time) =>
				(await electorateOf(protocolId, await written(protocolId), time)).count,
			votersNow: async (protocolId, time) =>
				(
					await electorateOf(protocolId, await written(protocolId), time)
				).voters.map(voterOf),
			electorateNow: async (protocolId, votes) => {
				// Nothing about the expected members either for somebody who may not read who came.
				const open = await ctx.access.canReadInternal(protocolId);
				const entries = open
					? await sourceEntries(readTree, people, protocolId)
					: [];
				const reached = await electoratesOf(
					open ? await meetingOf(protocolId) : undefined,
					entries,
					votes,
				);
				return reached.map(({ voters, decided, ...rest }) => ({
					...rest,
					recorded: entries.length > 0,
					voters: voters.map(voterOf),
					decided: decided.map(({ personId, eligible }) => ({
						person: { personId },
						eligible,
					})),
				}));
			},
			expectedPeople: async (typeId) =>
				(await readsType(typeId))
					? (await expectedOf(typeId)).map(
							({ personId, displayName, kind: personKind }) => ({
								personId,
								displayName,
								kind: personKind,
							}),
						)
					: [],
			expectedWeight: async (typeId) =>
				(await readsType(typeId)) ? (await allOf(typeId))?.weight : undefined,
			quorumOf: async (typeId) =>
				(await readsType(typeId)) ? quorumFor(typeId) : undefined,
			setPresent,
			setTimes,
			addGuest,
			headcountNow: async (protocolId) =>
				headcount(
					await rights.voting(
						await meetingOf(protocolId),
						await written(protocolId),
					),
				),
			// Guests and contacts of the group do not count, as in `headcount().members`.
			expectedMembers: async (typeId) => {
				if (!(await readsType(typeId))) return undefined;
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
