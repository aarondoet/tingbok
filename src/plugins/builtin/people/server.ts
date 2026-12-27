import {
	AccessDenied,
	ActionAbort,
	defineServer,
	exportsFor,
} from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { asc, eq } from "drizzle-orm";
import * as v from "valibot";
import {
	createPeopleService,
	definePoints,
	PeopleError,
	type PeopleErrorCode,
} from "./service.ts";
import { CSV_FILE_ERRORS } from "./csv.ts";
import { MAX_CSV_BYTES } from "./csv-decode.ts";
import {
	createCsv,
	CSV_FILES,
	ROW_REASONS,
	ROW_STATUSES,
} from "./csv-import.ts";
import { registerDatasets } from "./datasets.ts";
import { refusalReason } from "./errors.ts";
import { createFields } from "./fields.ts";
import { exportPerson } from "./person-export.ts";
import { guestAssign } from "./identity.ts";
import {
	MAX_WEIGHT,
	peopleGroup,
	peopleGroupMember,
	person,
	PERSON_KINDS,
} from "./schema.ts";
import {
	GROUP_KIND,
	groupEntry,
	PERSON_KIND,
	personEntry,
	personSource,
	SEARCH_KINDS,
} from "./search.ts";
import type { PeopleExports, PersonBadge } from "./types.ts";
import manifest from "./manifest.ts";

/** The accounts one backfill page visits. */
const BACKFILL_PAGE = 200;
/** The most people one full search sync reads in one pass. */
const SYNC_LIMIT = 100_000;

const personId = v.pipe(v.string(), v.regex(/^P-\d+$/));
const text = (max: number) =>
	v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(max));
const optionalText = (max: number) =>
	v.optional(v.pipe(v.string(), v.trim(), v.maxLength(max)));
const handle = v.pipe(v.string(), v.trim(), v.maxLength(32));
const failure = v.object({
	ok: v.literal(false),
	error: v.string(),
	reasons: v.optional(v.array(v.string())),
});
/** The result of an action that can be refused: success with a value, or the code of the refusal. */
const result = <S extends v.GenericSchema>(success: S) =>
	v.union([v.object({ ok: v.literal(true), value: success }), failure]);

const summary = v.object({
	personId: v.string(),
	handle: v.optional(v.string()),
	displayName: v.string(),
	kind: v.picklist(PERSON_KINDS),
	archived: v.boolean(),
	forgotten: v.boolean(),
	reminders: v.boolean(),
});
const groupSummary = v.object({
	groupId: v.string(),
	handle: v.string(),
	displayName: v.string(),
	description: v.optional(v.string()),
	archived: v.boolean(),
	reminders: v.boolean(),
});
const personCard = v.object({
	...summary.entries,
	/** What only those see who manage the people; absent for everybody else. */
	details: v.optional(
		v.object({
			badges: v.array(
				v.object({ label: v.string(), text: v.optional(v.string()) }),
			),
			email: v.nullable(v.string()),
			locale: v.nullable(v.string()),
			note: v.nullable(v.string()),
			userId: v.nullable(v.string()),
		}),
	),
	/** The extra fields of plugins that the reader may see; without a value only for those who can add one. */
	fields: v.array(
		v.object({
			key: v.string(),
			label: v.string(),
			hint: v.optional(v.string()),
			type: v.picklist(["text", "multiline", "date", "choice"]),
			options: v.array(v.object({ value: v.string(), label: v.string() })),
			value: v.string(),
		}),
	),
	groups: v.array(
		v.object({
			groupId: v.string(),
			displayName: v.string(),
			role: v.nullable(v.string()),
		}),
	),
});
const groupWithMembers = v.object({
	...groupSummary.entries,
	reminders: v.boolean(),
	members: v.array(
		v.object({
			...summary.entries,
			role: v.nullable(v.string()),
			weight: v.nullable(v.number()),
		}),
	),
});

const groupMember = v.object({
	personId,
	role: optionalText(100),
	weight: v.optional(
		v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(MAX_WEIGHT)),
	),
});

const csvInput = v.object({
	file: v.picklist(CSV_FILES),
	/** The decoded text of the file. */
	text: v.pipe(v.string(), v.maxLength(MAX_CSV_BYTES)),
});
const csvOutput = v.union([
	v.object({
		ok: v.literal(true),
		value: v.object({
			rows: v.array(
				v.object({
					row: v.number(),
					status: v.picklist(ROW_STATUSES),
					label: v.string(),
					group: v.optional(v.string()),
					reason: v.optional(v.picklist(ROW_REASONS)),
					detail: v.optional(v.string()),
					changed: v.optional(v.array(v.string())),
				}),
			),
			ignoredColumns: v.array(v.string()),
			newGroups: v.array(v.string()),
		}),
	}),
	v.object({
		ok: v.literal(false),
		/** `conflict`: the registry changed while the import ran, and nothing was imported. */
		error: v.picklist([...CSV_FILE_ERRORS, "conflict"]),
		row: v.optional(v.number()),
	}),
]);

const declared = {
	pickPeople: {
		input: v.object({
			query: v.optional(v.string()),
			includeGroups: v.optional(v.boolean()),
			includeArchived: v.optional(v.boolean()),
			kinds: v.optional(v.array(v.picklist(PERSON_KINDS))),
			/** Offers only the people of this people group; groups are not narrowed. */
			groupId: v.optional(v.string()),
		}),
		output: v.object({
			people: v.array(summary),
			groups: v.array(groupSummary),
		}),
	},
	listPeople: {
		input: v.object({
			query: v.optional(v.string()),
			kinds: v.optional(v.array(v.picklist(PERSON_KINDS))),
			includeArchived: v.optional(v.boolean()),
			groupId: v.optional(v.string()),
		}),
		output: v.object({
			/** Whether the reader manages the people, or only reads the directory. */
			manages: v.boolean(),
			people: v.array(summary),
		}),
	},
	getPerson: { input: v.object({ personId }), output: v.nullable(personCard) },
	similarPeople: {
		input: v.object({ displayName: text(200) }),
		output: v.array(
			v.object({ ...summary.entries, note: v.optional(v.string()) }),
		),
	},
	createPerson: {
		input: v.object({
			displayName: text(200),
			kind: v.picklist(["guest", "contact"]),
			handle: v.optional(handle),
			email: v.optional(
				v.pipe(v.string(), v.trim(), v.email(), v.maxLength(254)),
			),
			locale: optionalText(35),
			note: optionalText(2000),
			reminders: v.optional(v.boolean()),
		}),
		output: result(v.object({ personId: v.string() })),
	},
	updatePerson: {
		input: v.object({
			personId,
			displayName: v.optional(text(200)),
			email: v.optional(
				v.nullable(v.pipe(v.string(), v.trim(), v.email(), v.maxLength(254))),
			),
			locale: v.optional(
				v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(35))),
			),
			note: v.optional(
				v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(2000))),
			),
			reminders: v.optional(v.boolean()),
			/** The extra fields of plugins, by their key. */
			fields: v.optional(v.record(v.string(), v.nullable(v.string()))),
		}),
		output: result(v.null()),
	},
	archivePerson: {
		input: v.object({ personId, overrideReason: optionalText(500) }),
		output: result(v.null()),
	},
	restorePerson: { input: v.object({ personId }), output: result(v.null()) },
	mergePeople: {
		input: v.object({
			fromPersonId: personId,
			intoPersonId: personId,
			overrideReason: optionalText(500),
		}),
		output: result(v.object({ personId: v.string() })),
	},
	linkPerson: {
		input: v.object({ personId, userId: v.string() }),
		output: result(v.null()),
	},
	forgetPerson: {
		input: v.object({ personId, overrideReason: optionalText(500) }),
		output: result(v.null()),
	},
	exportPerson: {
		input: v.object({ personId }),
		output: result(
			v.object({
				filename: v.string(),
				/** The archive's bytes in base64. */
				zip: v.string(),
				others: v.number(),
				internal: v.number(),
				notIncluded: v.array(v.string()),
			}),
		),
	},
	searchAccounts: {
		input: v.object({ query: v.string() }),
		output: v.array(
			v.object({
				id: v.string(),
				name: v.string(),
				username: v.optional(v.string()),
				email: v.string(),
			}),
		),
	},
	listGroups: {
		input: v.object({ includeArchived: v.optional(v.boolean()) }),
		output: v.array(groupSummary),
	},
	getGroup: {
		input: v.object({ groupId: v.string() }),
		output: v.nullable(groupWithMembers),
	},
	createGroup: {
		input: v.object({
			handle,
			displayName: text(200),
			description: optionalText(2000),
			reminders: v.optional(v.boolean()),
		}),
		output: result(v.object({ groupId: v.string() })),
	},
	updateGroup: {
		input: v.object({
			groupId: v.string(),
			displayName: v.optional(text(200)),
			description: v.optional(
				v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(2000))),
			),
			reminders: v.optional(v.boolean()),
		}),
		output: result(v.null()),
	},
	setGroupArchived: {
		input: v.object({ groupId: v.string(), archived: v.boolean() }),
		output: result(v.null()),
	},
	setGroupMembers: {
		input: v.object({
			groupId: v.string(),
			members: v.array(groupMember),
		}),
		output: result(v.null()),
	},
	runBackfill: { input: v.object({}), output: v.null() },
	previewCsv: { input: csvInput, output: csvOutput },
	importCsv: { input: csvInput, output: csvOutput },
	exportCsv: {
		input: v.object({ file: v.picklist(CSV_FILES) }),
		output: v.string(),
	},
} as const;

export default defineServer({
	manifest,
	actions: declared,
	setup: (ctx) => {
		const { actions, hooks, jobs, settings } = ctx;
		const points = definePoints(ctx);
		const fields = createFields(ctx);
		const service = createPeopleService({
			ctx,
			points,
			fields,
			now: () => Temporal.Now.instant(),
		});
		registerDatasets(ctx.datasets, {
			forgetUnused: service.forgetUnused,
			fields,
		});

		/** Runs `fn` in a savepoint so a refusal rolls back its partial writes, and reports the refusal as a result. */
		async function attempt<T>(
			db: Parameters<typeof service.mergePeople>[0],
			fn: (tx: typeof db) => Promise<T>,
		) {
			try {
				const value = await db.transaction(async (tx) => fn(tx as typeof db));
				return { ok: true as const, value };
			} catch (error) {
				if (!(error instanceof PeopleError)) throw error;
				return {
					ok: false as const,
					error: error.code as PeopleErrorCode,
					...(error.denials.length > 0
						? { reasons: error.denials.map((denial) => denial.reason()) }
						: {}),
				};
			}
		}

		// -- Account events ------------------------------------------------------------------------

		hooks.after("user.created", async (user) => {
			if (!(await settings.global.get()).autoCreatePeople) return;
			await ctx.db.transaction((tx) => service.memberForUser(tx, user));
		});
		hooks.after("user.updated", async ({ userId, changed }) => {
			await ctx.db.transaction((tx) =>
				service.refreshFromUser(tx, userId, changed),
			);
		});
		hooks.after("user.deleted", async ({ userId }) => {
			await ctx.db.transaction((tx) => service.archiveForUser(tx, userId));
		});

		// -- The backfill ---------------------------------------------------------------------------

		/** Creates members for existing accounts, a page at a time; idempotent, so a rerun adds nothing. */
		jobs.define<{ after?: string }>("backfill", async ({ after }) => {
			if (!(await settings.global.get()).autoCreatePeople) return;
			const page = await ctx.db.transaction((tx) =>
				service.backfillPage(tx, after, BACKFILL_PAGE),
			);
			if (page.next !== undefined) {
				await jobs.enqueue(
					"backfill",
					{ after: page.next },
					{ key: `backfill:${page.next}` },
				);
			}
		});
		hooks.after("plugin.enable", async ({ pluginId }) => {
			if (pluginId === ctx.id) {
				await jobs.enqueue("backfill", {}, { key: "backfill:start" });
			}
			if (pluginId === ctx.id || pluginId === "builtin:search") {
				await jobs.enqueue("sync-search", {}, { key: "sync-search" });
			}
			await jobs.enqueue("settle-fields", {}, { key: "settle-fields" });
		});

		// -- The extra fields of merged and forgotten people ----------------------------------------

		/** Brings the extra fields of a record in line: those of a merged person move on, a forgotten one has none. */
		async function settleFields(personId: string) {
			const root = await service.getPerson(ctx.db, { personId });
			if (!root) return;
			if (root.forgotten) {
				await fields.clear(await service.recordsOf(ctx.db, root.personId));
			} else if (root.personId !== personId) {
				await fields.move(personId, root.personId);
			}
		}
		hooks.after("builtin:people/person.merged", (payload) =>
			settleFields(mergeRef(payload).fromPersonId),
		);
		hooks.after("builtin:people/person.forgotten", (payload) =>
			settleFields(personRef(payload).personId),
		);
		// A plugin that was off missed the merges and the forgetting in the meantime.
		jobs.define("settle-fields", async () => {
			const values = await fields.valuesOf(await service.goneRecords(ctx.db));
			for (const personId of values.keys()) await settleFields(personId);
		});

		// -- The search index -----------------------------------------------------------------------

		/**
		 * The search plugin's push API, when it is enabled: the index is filled only then. Its kinds are registered
		 * on every lookup (idempotent), so a live write never precedes the kind it needs.
		 */
		async function searchIndex() {
			const index = ctx.plugins.get("builtin:search");
			if (!index) return undefined;
			for (const kind of SEARCH_KINDS) await index.registerSourceKind(kind);
			return index;
		}

		// Other plugins' hook payloads are untyped, so each one is checked against its shape here.
		const personRef = (payload: unknown) =>
			v.parse(v.object({ personId: v.string() }), payload);
		const groupRef = (payload: unknown) =>
			v.parse(v.object({ groupId: v.string() }), payload);
		const mergeRef = (payload: unknown) =>
			v.parse(
				v.object({ fromPersonId: v.string(), intoPersonId: v.string() }),
				payload,
			);

		/** Writes a person's entry, or removes it when the person is forgotten (merged people resolve to their root). */
		async function indexPerson(personId: string) {
			const index = await searchIndex();
			if (!index) return;
			const found = await service.getPerson(ctx.db, { personId });
			if (!found || found.forgotten) {
				await index.removeEntry(personSource(personId));
				return;
			}
			await index.upsertEntry(personEntry(found));
		}

		async function indexGroup(groupId: string) {
			const index = await searchIndex();
			if (!index) return;
			const found = await service.getGroup(ctx.db, groupId);
			if (!found) return;
			await index.upsertEntry(groupEntry(found));
		}

		hooks.after("builtin:people/person.created", (payload) =>
			indexPerson(personRef(payload).personId),
		);
		hooks.after("builtin:people/person.updated", (payload) =>
			indexPerson(personRef(payload).personId),
		);
		hooks.after("builtin:people/person.archived", (payload) =>
			indexPerson(personRef(payload).personId),
		);
		hooks.after("builtin:people/person.restored", (payload) =>
			indexPerson(personRef(payload).personId),
		);
		hooks.after("builtin:people/person.forgotten", (payload) =>
			indexPerson(personRef(payload).personId),
		);
		hooks.after("builtin:people/person.merged", async (payload) => {
			const { fromPersonId, intoPersonId } = mergeRef(payload);
			await (await searchIndex())?.removeEntry(personSource(fromPersonId));
			await indexPerson(intoPersonId);
		});
		hooks.after("builtin:people/people-group.created", (payload) =>
			indexGroup(groupRef(payload).groupId),
		);
		hooks.after("builtin:people/people-group.changed", (payload) =>
			indexGroup(groupRef(payload).groupId),
		);
		hooks.after("builtin:people/people-group.archived", (payload) =>
			indexGroup(groupRef(payload).groupId),
		);

		/**
		 * Registers the kinds and writes every person and group, then removes the entries the run did not
		 * write. Idempotent: a rerun writes nothing that is unchanged.
		 */
		jobs.define("sync-search", async () => {
			const index = await searchIndex();
			if (!index) return;
			const personRun = await index.beginSync(PERSON_KIND);
			const people = await service.listPeople(ctx.db, {
				includeArchived: true,
				limit: SYNC_LIMIT,
			});
			for (const person of people) {
				if (person.forgotten) continue;
				await index.upsertEntry(personEntry(person), { syncRun: personRun });
			}
			await index.endSync(PERSON_KIND, personRun);

			const groupRun = await index.beginSync(GROUP_KIND);
			for (const group of await service.listGroups(ctx.db, {
				includeArchived: true,
			})) {
				await index.upsertEntry(groupEntry(group), { syncRun: groupRun });
			}
			await index.endSync(GROUP_KIND, groupRun);
		});
		hooks.after("builtin:search/rebuild", () =>
			jobs.enqueue("sync-search", {}, { key: "sync-search" }),
		);

		// -- Lint -----------------------------------------------------------------------------------

		hooks.collect("lint.directory", async () => service.directory(ctx.db));

		// -- Mentions -------------------------------------------------------------------------------

		hooks.collect("mention.resolve", async ({ name, field }) => {
			const found = await service.resolveHandle(ctx.db, name);
			if (!found) return undefined;
			if (found.type === "people-group") {
				if (field === "proposers") return undefined;
				return {
					tier: "registry" as const,
					kind: "people-group",
					id: found.groupId,
					label: found.displayName,
					pluginId: ctx.id,
				};
			}
			return {
				tier: "registry" as const,
				kind: "person",
				id: found.personId,
				label: found.displayName,
				pluginId: ctx.id,
			};
		});
		hooks.collect("mention.suggest", async ({ query, field }) => {
			const { showGuestsInSuggestions } = await settings.global.get();
			const people = await service.listPeople(ctx.db, {
				query,
				limit: 10,
				...(showGuestsInSuggestions
					? {}
					: { kinds: ["member", "contact"] as const }),
			});
			const claims = people
				.filter((entry) => entry.handle)
				.map((entry) => ({
					tier: "registry" as const,
					kind: "person",
					id: entry.personId,
					label: entry.displayName,
					pluginId: ctx.id,
				}));
			if (field === "proposers") return claims;
			const groups = (await service.listGroups(ctx.db))
				.filter(
					(group) =>
						group.handle.includes(query.toLowerCase()) ||
						group.displayName.toLowerCase().includes(query.toLowerCase()),
				)
				.map((group) => ({
					tier: "registry" as const,
					kind: "people-group",
					id: group.groupId,
					label: group.displayName,
					pluginId: ctx.id,
				}));
			return [...claims, ...groups];
		});

		// Whoever the code acts for sees no more of the registry than on its pages.
		const reads = () =>
			ctx.permissions.allows({ permission: "builtin:people.read" });
		const manages = () =>
			ctx.permissions.allows({ permission: "builtin:people.manage" });

		// -- Actions: reading -----------------------------------------------------------------------

		actions.define("pickPeople", {
			...declared.pickPeople,
			permission: "builtin:people.read",
			handler: async (input, { db }) => ({
				people: await service.listPeople(db, {
					...(input.query !== undefined ? { query: input.query } : {}),
					...(input.kinds ? { kinds: input.kinds } : {}),
					...(input.includeArchived ? { includeArchived: true } : {}),
					...(input.groupId ? { groupId: input.groupId } : {}),
					limit: 50,
				}),
				groups: input.includeGroups
					? (
							await service.listGroups(db, {
								includeArchived: !!input.includeArchived,
							})
						).filter(
							(group) =>
								!input.query ||
								group.displayName
									.toLowerCase()
									.includes(input.query.toLowerCase()) ||
								group.handle.includes(input.query.toLowerCase()),
						)
					: [],
			}),
		});
		actions.define("listGroups", {
			...declared.listGroups,
			permission: "builtin:people.read",
			handler: (input, { db }) => service.listGroups(db, input),
		});
		actions.define("getGroup", {
			...declared.getGroup,
			permission: "builtin:people.read",
			handler: (input, { db }) => groupWithMembersOf(db, input.groupId),
		});

		actions.define("listPeople", {
			...declared.listPeople,
			permission: "builtin:people.read",
			handler: async (input, { db }) => ({
				manages: await manages(),
				people: await service.listPeople(db, {
					...(input.query !== undefined ? { query: input.query } : {}),
					...(input.kinds ? { kinds: input.kinds } : {}),
					...(input.includeArchived ? { includeArchived: true } : {}),
					...(input.groupId ? { groupId: input.groupId } : {}),
				}),
			}),
		});
		actions.define("getPerson", {
			...declared.getPerson,
			permission: "builtin:people.read",
			handler: (input, { db }) => personCardOf(db, input.personId),
		});
		// -- Actions: managing ----------------------------------------------------------------------

		actions.define("similarPeople", {
			...declared.similarPeople,
			permission: "builtin:people.manage",
			handler: (input, { db }) => service.namedLike(db, input.displayName),
		});
		actions.define("createPerson", {
			...declared.createPerson,
			permission: "builtin:people.manage",
			audit: false,
			handler: (input, { db }) =>
				attempt(db, (tx) =>
					service.createPerson(tx, {
						displayName: input.displayName,
						kind: input.kind,
						...(input.handle ? { handle: input.handle } : {}),
						...(input.email ? { email: input.email } : {}),
						...(input.locale ? { locale: input.locale } : {}),
						...(input.note ? { note: input.note } : {}),
						...(input.reminders !== undefined
							? { reminders: input.reminders }
							: {}),
					}),
				),
		});
		actions.define("updatePerson", {
			...declared.updatePerson,
			permission: "builtin:people.manage",
			handler: ({ personId: id, ...patch }, { db }) =>
				attempt(db, async (tx) => {
					await service.updatePerson(tx, id, definedOnly(patch));
					return null;
				}),
		});
		actions.define("archivePerson", {
			...declared.archivePerson,
			permission: "builtin:people.manage",
			handler: (input, { db }) =>
				attempt(db, async (tx) => {
					await service.archivePerson(tx, input.personId, input);
					return null;
				}),
		});
		actions.define("restorePerson", {
			...declared.restorePerson,
			permission: "builtin:people.manage",
			handler: (input, { db }) =>
				attempt(db, async (tx) => {
					await service.restorePerson(tx, input.personId);
					return null;
				}),
		});
		actions.define("mergePeople", {
			...declared.mergePeople,
			permission: "builtin:people.manage",
			handler: (input, { db }) =>
				attempt(db, (tx) =>
					service.mergePeople(
						tx,
						input.fromPersonId,
						input.intoPersonId,
						input,
					),
				),
		});
		actions.define("linkPerson", {
			...declared.linkPerson,
			permission: "builtin:people.manage",
			handler: (input, { db }) =>
				attempt(db, async (tx) => {
					await service.linkToAccount(tx, input.personId, input.userId);
					return null;
				}),
		});
		actions.define("forgetPerson", {
			...declared.forgetPerson,
			permission: "builtin:people.manage",
			handler: (input, { db }) =>
				attempt(db, async (tx) => {
					await service.forgetPerson(tx, input.personId, input);
					return null;
				}),
		});
		actions.define("exportPerson", {
			...declared.exportPerson,
			permission: "builtin:people.manage",
			handler: (input, { db, actor }) =>
				attempt(db, async (tx) => {
					const { zip, ...rest } = await exportPerson(
						{
							service,
							datasets: {
								all: ctx.datasets.all,
								// Which records are about the person is a question for the system; what they say to
								// whoever exports them, `disclose` decides for that user.
								list: (key, query) =>
									ctx.asSystem(() => ctx.datasets.list(key, query)),
								disclose: ctx.datasets.disclose,
							},
							users: ctx.users,
							audit: (inner, entry) => ctx.audit.write(inner, entry),
							timeZone: () => ctx.time.getTimezone(),
							now: () => Temporal.Now.instant(),
						},
						tx,
						{
							personId: input.personId,
							userId: actor.kind === "user" ? actor.id : undefined,
						},
					);
					return { ...rest, zip: zip.toString("base64") };
				}),
		});
		actions.define("searchAccounts", {
			...declared.searchAccounts,
			permission: "builtin:people.manage",
			handler: async (input) =>
				(await ctx.users.search(input.query, { limit: 10 })).map((user) => ({
					id: user.id,
					name: user.name,
					...(user.username ? { username: user.username } : {}),
					email: user.email,
				})),
		});
		actions.define("createGroup", {
			...declared.createGroup,
			permission: "builtin:people.manage",
			handler: (input, { db }) =>
				attempt(db, (tx) =>
					service.createGroup(tx, {
						handle: input.handle,
						displayName: input.displayName,
						...(input.description ? { description: input.description } : {}),
						...(input.reminders !== undefined
							? { reminders: input.reminders }
							: {}),
					}),
				),
		});
		actions.define("updateGroup", {
			...declared.updateGroup,
			permission: "builtin:people.manage",
			handler: ({ groupId, ...patch }, { db }) =>
				attempt(db, async (tx) => {
					await service.updateGroup(tx, groupId, definedOnly(patch));
					return null;
				}),
		});
		actions.define("setGroupArchived", {
			...declared.setGroupArchived,
			permission: "builtin:people.manage",
			handler: (input, { db }) =>
				attempt(db, async (tx) => {
					await service.setGroupArchived(tx, input.groupId, input.archived);
					return null;
				}),
		});
		actions.define("setGroupMembers", {
			...declared.setGroupMembers,
			permission: "builtin:people.manage",
			handler: (input, { db }) =>
				attempt(db, async (tx) => {
					await service.setMembers(tx, input.groupId, input.members);
					return null;
				}),
		});
		actions.define("runBackfill", {
			...declared.runBackfill,
			permission: "builtin:people.manage",
			handler: async () => {
				await jobs.enqueue("backfill", {}, { key: "backfill:start" });
				return null;
			},
		});

		// -- Actions: CSV ---------------------------------------------------------------------------

		const csv = createCsv({
			service,
			fields,
			users: ctx.users,
			audit: (tx, entry) => ctx.audit.write(tx, entry),
		});
		actions.define("previewCsv", {
			...declared.previewCsv,
			permission: "builtin:people.manage",
			handler: ({ file, text: content }, { db }) =>
				csv.preview(db, file, content),
		});
		actions.define("importCsv", {
			...declared.importCsv,
			permission: "builtin:people.manage",
			handler: async ({ file, text: content }, { db }) => {
				const done = await attempt(db, (tx) => csv.run(tx, file, content));
				return done.ok ? done.value : { ok: false, error: "conflict" };
			},
		});
		actions.define("exportCsv", {
			...declared.exportCsv,
			permission: "builtin:people.manage",
			handler: ({ file }, { db }) => csv.write(db, file),
		});

		// -- Cards ----------------------------------------------------------------------------------

		async function personCardOf(db: typeof ctx.db, id: string) {
			const found = await service.getPerson(db, { personId: id });
			if (!found) return null;
			const [row] = await db
				.select()
				.from(person)
				.where(eq(person.id, found.personId));
			const groups = await db
				.select({
					groupId: peopleGroup.id,
					displayName: peopleGroup.displayName,
					role: peopleGroupMember.role,
				})
				.from(peopleGroupMember)
				.innerJoin(peopleGroup, eq(peopleGroup.id, peopleGroupMember.groupId))
				.where(eq(peopleGroupMember.personId, found.personId));
			const managing = await manages();
			return {
				...found,
				...(managing ? { details: await detailsOf(row!) } : {}),
				fields: found.forgotten ? [] : await fieldsOfCard(managing, row!.id),
				groups,
			};
		}

		/** What a card says to those who manage the people. */
		async function detailsOf(row: typeof person.$inferSelect) {
			const badges = (await ctx.hooks.run(points.resolveExtra, {
				personId: row.id,
			})) as unknown as PersonBadge[];
			return {
				badges: badges.map(({ label, text }) => ({
					label: (label as unknown as () => string)(),
					...(text === undefined ? {} : { text }),
				})),
				email: row.email,
				locale: row.locale,
				note: row.note,
				userId: row.userId,
			};
		}

		/** The extra fields of a card: a manager can fill in the empty ones. */
		async function fieldsOfCard(managing: boolean, personId: string) {
			const shown = await fields.shown([personId], { manages: managing });
			return shown.flatMap(({ field, values }) => {
				const value = values.get(personId) ?? "";
				if (value === "" && !managing) return [];
				return [
					{
						key: field.key,
						label: field.label(),
						...(field.hint ? { hint: field.hint() } : {}),
						type: field.type,
						options: (field.options ?? []).map((option) => ({
							value: option.value,
							label: option.label(),
						})),
						value,
					},
				];
			});
		}

		async function groupWithMembersOf(db: typeof ctx.db, groupId: string) {
			const group = await service
				.requireGroup(db, groupId)
				.catch(() => undefined);
			if (!group) return null;
			const rows = await db
				.select({
					id: person.id,
					role: peopleGroupMember.role,
					weight: peopleGroupMember.weight,
				})
				.from(peopleGroupMember)
				.innerJoin(person, eq(person.id, peopleGroupMember.personId))
				.where(eq(peopleGroupMember.groupId, groupId))
				.orderBy(asc(peopleGroupMember.position));
			const members = [];
			for (const row of rows) {
				const found = await service.getPerson(db, { personId: row.id });
				members.push({ ...found!, role: row.role, weight: row.weight });
			}
			return {
				groupId: group.id,
				handle: group.handle,
				displayName: group.displayName,
				...(group.description ? { description: group.description } : {}),
				archived: group.archivedAt !== null,
				reminders: group.reminders,
				members,
			};
		}

		// -- Exports --------------------------------------------------------------------------------

		const createGuest: PeopleExports["createGuest"] = ({ displayName, note }) =>
			ctx.db.transaction((tx) =>
				service.createPerson(tx, {
					displayName,
					kind: "guest",
					...(note ? { note } : {}),
				}),
			);

		// The owner of `P` answers the ID pass for attached guest entries (see `guestAssign`).
		ctx.identity.assign(guestAssign(createGuest));

		/** Runs a change for another plugin: only for those who manage the people, and a refusal names its reason. */
		async function change<T>(
			run: (tx: typeof ctx.db) => Promise<T>,
		): Promise<T> {
			if (!(await manages())) throw new AccessDenied();
			try {
				return await ctx.db.transaction((tx) => run(tx as typeof ctx.db));
			} catch (error) {
				if (!(error instanceof PeopleError)) throw error;
				throw new ActionAbort(refusalReason(error), { cause: error });
			}
		}
		/** What another plugin passes is checked as what the pages send. */
		const checked = <N extends keyof typeof declared>(
			name: N,
			input: unknown,
		) =>
			v.parse(declared[name].input, input) as v.InferOutput<
				(typeof declared)[N]["input"]
			>;

		return exportsFor((caller): PeopleExports => ({
			getPerson: async (ref) =>
				(await reads()) ? service.getPerson(ctx.db, ref) : undefined,
			resolveHandle: async (value) =>
				(await reads()) ? service.resolveHandle(ctx.db, value) : undefined,
			createGuest: async (input) => {
				if (!(await manages())) throw new AccessDenied();
				return createGuest(input);
			},
			createPerson: (input) =>
				change((tx) =>
					service.createPerson(tx, definedOnly(checked("createPerson", input))),
				),
			updatePerson: (id, input) =>
				change((tx) => {
					const { personId, ...patch } = checked("updatePerson", {
						...input,
						personId: id,
					});
					return service.updatePerson(tx, personId, definedOnly(patch));
				}),
			archivePerson: (id, options) =>
				change((tx) => service.archivePerson(tx, id, options)),
			restorePerson: (id) => change((tx) => service.restorePerson(tx, id)),
			mergePeople: ({ fromPersonId, intoPersonId, ...options }) =>
				change((tx) =>
					service.mergePeople(tx, fromPersonId, intoPersonId, options),
				),
			linkPerson: (id, userId) =>
				change((tx) => service.linkToAccount(tx, id, userId)),
			forgetPerson: (id, options) =>
				change((tx) => service.forgetPerson(tx, id, options)),
			listPeople: async (options) =>
				(await reads()) ? service.listPeople(ctx.db, options) : [],
			listGroups: async (options) =>
				(await reads()) ? service.listGroups(ctx.db, options) : [],
			createGroup: (input) =>
				change((tx) =>
					service.createGroup(tx, definedOnly(checked("createGroup", input))),
				),
			updateGroup: (id, input) =>
				change((tx) => {
					const { groupId, ...patch } = checked("updateGroup", {
						...input,
						groupId: id,
					});
					return service.updateGroup(tx, groupId, definedOnly(patch));
				}),
			setGroupArchived: (id, archived) =>
				change((tx) => service.setGroupArchived(tx, id, archived)),
			setMembers: (id, members) =>
				change((tx) =>
					service.setMembers(tx, id, v.parse(v.array(groupMember), members)),
				),
			addMember: (id, member) =>
				change((tx) =>
					service.addMember(tx, id, definedOnly(v.parse(groupMember, member))),
				),
			removeMember: (id, personId) =>
				change((tx) => service.removeMember(tx, id, personId)),
			membersOf: async (groupId, options) =>
				(await reads()) ? service.membersOf(ctx.db, groupId, options) : [],
			memberWeights: async (groupId) =>
				(await reads()) ? service.memberWeights(ctx.db, groupId) : [],
			expand: async (handles) =>
				(await reads()) ? service.expand(ctx.db, handles) : [],
			// Addresses are for those who manage the people.
			recipientsOf: async (refs) =>
				(await manages())
					? service.recipientsOf(ctx.db, refs, "en")
					: { recipients: [], omitted: [...refs] },
			userIdOf: async (id) =>
				(await reads()) ? service.userIdOf(ctx.db, id) : undefined,
			personOfUser: async (userId) =>
				(await reads()) ? service.personOfUser(ctx.db, userId) : undefined,
			registerField: (field) => fields.register(caller, field),
			fieldsOf: async (refs) => {
				if (!(await reads())) return [];
				const ids = new Set<string>();
				for (const ref of refs) {
					const found = await service.getPerson(ctx.db, ref);
					if (found && !found.forgotten) ids.add(found.personId);
				}
				const shown = await fields.shown([...ids], {
					manages: await manages(),
				});
				return shown.flatMap(({ field, values }) =>
					[...values].map(([personId, value]) => ({
						personId,
						field: field.key,
						label: field.label,
						value,
					})),
				);
			},
		}));
	},
});

/** The patch without its undefined values (an absent field means "leave it"). */
function definedOnly<T extends Record<string, unknown>>(patch: T): T {
	return Object.fromEntries(
		Object.entries(patch).filter(([, value]) => value !== undefined),
	) as T;
}
