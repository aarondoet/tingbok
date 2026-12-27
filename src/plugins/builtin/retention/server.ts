import {
	AccessDenied,
	defineServer,
	exportsFor,
	HookAbort,
	type I18nKey,
	type PluginDb,
} from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { sql } from "drizzle-orm";
import * as v from "valibot";
import { EXEMPT_REASONS } from "./decisions.ts";
import { type DueDeps, duePages } from "./due.ts";
import { m } from "./i18n.gen.js";
import manifest, { globalSettings } from "./manifest.ts";
import { hasWork, work } from "./runs.ts";
import { policy } from "./schema.ts";
import {
	fits,
	heldOf,
	liftHold,
	listDatasets,
	listHolds,
	listMarks,
	listRuns,
	purgeable,
	savePolicies,
	setExempt,
	setHold,
	titlesOf,
} from "./service.ts";
import {
	MAX_DAYS,
	POLICY_STATUSES,
	type Policy,
	type RecordToPurge,
	type RetentionExports,
} from "./types.ts";

const PERMISSION = "builtin:retention.manage";
/** The due records the preview names. */
const SAMPLES = 10;
/** The wall-clock hour the daily run starts at, in UTC. */
const DAILY_HOUR = 2;
/** The protocols of one day the hold form offers. */
const MAX_PROTOCOLS = 50;

const id = v.pipe(v.string(), v.minLength(1), v.maxLength(200));
const policies = v.pipe(
	v.array(
		v.object({
			typeId: v.pipe(v.string(), v.maxLength(200)),
			status: v.picklist(["", ...POLICY_STATUSES]),
			days: v.nullable(
				v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(MAX_DAYS)),
			),
		}),
	),
	v.maxLength(2000),
);
const holdReason = v.pipe(
	v.string(),
	v.trim(),
	v.minLength(1),
	v.maxLength(500),
);
const counts = v.object({
	marked: v.number(),
	purged: v.number(),
	released: v.number(),
	failed: v.number(),
	kept: v.optional(v.number()),
	error: v.optional(v.literal(true)),
});
const refusal = v.picklist([
	"unknown-dataset",
	"invalid-policies",
	"unknown-protocol",
	"already-held",
	"not-found",
	"busy",
]);
/** The answer of a change: done, or refused with a code the page has a text for. */
const outcome = v.object({ refused: v.optional(refusal) });

const declared = {
	overview: {
		input: v.object({}),
		output: v.object({
			graceDays: v.number(),
			datasets: v.array(
				v.object({
					key: v.string(),
					label: v.string(),
					effect: v.optional(v.picklist(["delete", "forget"])),
					exempt: v.optional(v.picklist(EXEMPT_REASONS)),
					byType: v.boolean(),
					byStatus: v.boolean(),
					policies,
					marked: v.number(),
				}),
			),
			types: v.array(v.object({ id: v.string(), name: v.string() })),
			holds: v.array(
				v.object({
					protocolId: v.string(),
					/** The plugin whose hold it is; absent for one of an administrator. */
					pluginId: v.optional(v.string()),
					title: v.string(),
					reason: v.string(),
					by: v.optional(v.string()),
					at: v.string(),
				}),
			),
			runs: v.array(
				v.object({
					id: v.string(),
					state: v.picklist(["running", "done", "failed"]),
					manual: v.boolean(),
					startedAt: v.string(),
					finishedAt: v.optional(v.string()),
					counts: v.record(v.string(), counts),
				}),
			),
		}),
	},
	preview: {
		input: v.object({ dataset: id, policies }),
		output: v.object({
			refused: v.optional(refusal),
			due: v.number(),
			samples: v.array(v.string()),
		}),
	},
	savePolicies: {
		input: v.object({ dataset: id, policies }),
		output: outcome,
	},
	marks: {
		input: v.object({
			state: v.picklist(["marked", "exempt"]),
			after: v.optional(v.object({ dataset: id, recordId: id })),
		}),
		output: v.object({
			marks: v.array(
				v.object({
					dataset: v.string(),
					recordId: v.string(),
					title: v.string(),
					at: v.string(),
					/** The day the grace period has passed, for a marked record. */
					purgeAt: v.optional(v.string()),
					/** Why a plugin would keep a marked record. */
					keptBecause: v.optional(v.string()),
				}),
			),
			more: v.boolean(),
		}),
	},
	setExempt: {
		input: v.object({ dataset: id, recordId: id, exempt: v.boolean() }),
		output: outcome,
	},
	findProtocols: {
		input: v.object({ typeId: id, date: v.pipe(v.string(), v.isoDate()) }),
		output: v.array(v.object({ id: v.string(), slug: v.string() })),
	},
	setHold: {
		input: v.object({
			protocolId: id,
			reason: holdReason,
		}),
		output: outcome,
	},
	liftHold: {
		input: v.object({ protocolId: id, pluginId: v.optional(id) }),
		output: outcome,
	},
	runNow: { input: v.object({}), output: v.object({}) },
};

export default defineServer({
	manifest,
	actions: declared,
	setup: (ctx) => {
		const now = () => Temporal.Now.instant();
		const dueDeps = (db: PluginDb): DueDeps => ({
			datasets: ctx.datasets,
			protocols: ctx.protocols,
			held: (ids) => heldOf(db, ids),
			personOf: async (personId) =>
				(await ctx.plugins.get("builtin:people")?.getPerson({ personId }))
					?.personId ?? personId,
			now,
		});
		const graceDays = async () =>
			v.parse(globalSettings, await ctx.settings.global.get()).graceDays;
		const storedPolicies = (db: PluginDb): Promise<Policy[]> =>
			db.select().from(policy);

		// -- What other plugins hear and decide ---------------------------------------------------------

		const recordsPurged = ctx.events.define(
			"records.purged",
			v.object({ dataset: v.string(), recordIds: v.array(v.string()) }),
		);
		const holdChanged = v.object({
			protocolId: v.string(),
			pluginId: v.optional(v.string()),
		});
		const holdSet = ctx.events.define("hold.set", holdChanged);
		const holdLifted = ctx.events.define("hold.lifted", holdChanged);
		const setting = { audit: ctx.audit, emit: holdSet.emit };
		const lifting = { audit: ctx.audit, emit: holdLifted.emit };
		const beforePurge = ctx.hooks.defineHook(
			"record.before-purge",
			v.object({ dataset: v.string(), recordId: v.string() }),
		);
		/** Why a plugin keeps a record; it throws when a handler fails. */
		const objectionTo = async (
			record: RecordToPurge,
		): Promise<I18nKey | undefined> => {
			try {
				await ctx.hooks.run(beforePurge as never, record as never);
				return undefined;
			} catch (error) {
				if (error instanceof HookAbort) return error.reason;
				throw error;
			}
		};

		// A held protocol cannot be deleted by anyone or anything.
		ctx.hooks.before("protocol.delete", async ({ protocolId }) => {
			const held = await heldOf(ctx.db, [protocolId]);
			if (held.has(protocolId)) throw new HookAbort(m.hold_veto);
		});

		ctx.availability.define("manage", () =>
			ctx.permissions.allows({ permission: PERMISSION }),
		);

		// -- Runs -------------------------------------------------------------------------------------

		ctx.jobs.define<{ requestedBy?: string }>("run", async (payload) => {
			const result = await work(
				{
					...dueDeps(ctx.db),
					db: ctx.db,
					graceDays,
					newId: () => crypto.randomUUID(),
					logger: ctx.logger,
					refused: async (record) => (await objectionTo(record)) !== undefined,
					purged: (tx, records) => recordsPurged.emit(tx, records),
					finished: (tx, { runId, failed, counts: done }) =>
						ctx.audit.write(tx, {
							action: "run.finished",
							subject: runId,
							data: { failed, counts: done },
						}),
				},
				payload.requestedBy,
			);
			if (result === "unfinished") await startRun({});
		});
		const startRun = (payload: { requestedBy?: string }) =>
			ctx.jobs.enqueue("run", payload, { key: "run" });

		// The daily run: each day's job queues the next day's. Setup does not queue it (the snapshot of the API runs
		// setup without a database); saving a policy, opening the page and enabling the plugin do, and the key of a day
		// makes every later call a no-op while that day's job is waiting.
		const scheduleDay = (day: Temporal.PlainDate) =>
			ctx.jobs.enqueue(
				"daily",
				{ day: day.toString() },
				{
					key: `daily:${day.toString()}`,
					startAfter: day
						.toZonedDateTime({
							timeZone: "UTC",
							plainTime: Temporal.PlainTime.from({ hour: DAILY_HOUR }),
						})
						.toInstant(),
				},
			);
		const nextDay = () =>
			now().toZonedDateTimeISO("UTC").toPlainDate().add({ days: 1 });
		ctx.jobs.define<{ day: string }>("daily", async () => {
			// Without a policy nothing is left to do; saving one starts the days again.
			if (!hasWork(await storedPolicies(ctx.db))) return;
			await scheduleDay(nextDay());
			await startRun({});
		});

		// The job of a day the plugin was off for did nothing, which ended the days.
		ctx.hooks.after("plugin.enable", async ({ pluginId }) => {
			if (pluginId === ctx.id && hasWork(await storedPolicies(ctx.db))) {
				await scheduleDay(nextDay());
			}
		});

		// -- The page ---------------------------------------------------------------------------------
		//
		// Whoever may manage the retention decides about the records of every plugin and every meeting type, so the
		// page reads them at system level. It shows names and dates of records, never their content.

		ctx.actions.define("overview", {
			...declared.overview,
			permission: PERMISSION,
			handler: (_input, { db }) =>
				ctx.asSystem(async () => {
					const datasets = await listDatasets(db, ctx.datasets);
					if (datasets.some((dataset) => hasWork(dataset.policies))) {
						await scheduleDay(nextDay());
					}
					const types = await ctx.types.readable();
					const holds = await Promise.all(
						(await listHolds(db)).map(async (entry) => ({
							protocolId: entry.protocolId,
							...(entry.pluginId === "" ? {} : { pluginId: entry.pluginId }),
							title:
								(await ctx.protocols.get(entry.protocolId))?.slug ??
								entry.protocolId,
							reason: entry.reason,
							by:
								entry.createdBy === null
									? undefined
									: (await ctx.users.get(entry.createdBy))?.name,
							at: entry.createdAt.toString(),
						})),
					);
					return {
						graceDays: await graceDays(),
						datasets,
						types: types.map(({ id: typeId, name }) => ({ id: typeId, name })),
						holds,
						runs: (await listRuns(db)).map((run) => ({
							...run,
							startedAt: run.startedAt.toString(),
							finishedAt: run.finishedAt?.toString(),
						})),
					};
				}),
		});

		ctx.actions.define("preview", {
			...declared.preview,
			permission: PERMISSION,
			handler: (input, { db }) =>
				ctx.asSystem(async () => {
					const none = { due: 0, samples: [] };
					const dataset = purgeable(ctx.datasets, input.dataset);
					if (dataset === undefined)
						return { refused: "unknown-dataset", ...none };
					if (!fits(dataset, input.policies))
						return { refused: "invalid-policies", ...none };
					// The dry run of a deletion asks this plugin's own veto, which needs a second connection of the pool of
					// two while this action holds the first: so only one preview runs at a time.
					// raw-sql: an advisory lock has no builder.
					const [lock] = (await db.execute(
						sql`SELECT pg_try_advisory_xact_lock(hashtext('builtin:retention/preview')) AS free`, // raw-sql: an advisory lock has no builder.
					)) as unknown as [{ free: boolean }];
					if (!lock.free) return { refused: "busy", ...none };
					let due = 0;
					const samples: string[] = [];
					for await (const { ids } of duePages(
						dueDeps(db),
						dataset,
						input.policies,
					)) {
						due += ids.length;
						samples.push(...ids.slice(0, SAMPLES - samples.length));
					}
					const titles = await ctx.datasets.titles(dataset.key, samples);
					return {
						due,
						samples: samples.map((sample) => titles.get(sample) ?? sample),
					};
				}),
		});

		ctx.actions.define("savePolicies", {
			...declared.savePolicies,
			permission: PERMISSION,
			handler: async (input, { db }) => {
				const dataset = purgeable(ctx.datasets, input.dataset);
				if (dataset === undefined) return { refused: "unknown-dataset" };
				if (!fits(dataset, input.policies))
					return { refused: "invalid-policies" };
				await savePolicies(db, ctx.audit, input);
				if (hasWork(input.policies)) await scheduleDay(nextDay());
				return {};
			},
		});

		ctx.actions.define("marks", {
			...declared.marks,
			permission: PERMISSION,
			handler: async (input, { db }) => {
				const { marks, more } = await listMarks(db, input);
				const title = await ctx.asSystem(() => titlesOf(ctx.datasets, marks));
				const grace = await graceDays();
				/** What a marked record waits for: its day, and the objection of a plugin (a failing one is in the log). */
				const waiting = async (entry: (typeof marks)[number]) => {
					const { dataset, recordId } = entry;
					const objection = await objectionTo({ dataset, recordId }).catch(
						() => undefined,
					);
					return {
						purgeAt: entry.at.add({ hours: grace * 24 }).toString(),
						...(objection === undefined
							? {}
							: { keptBecause: (objection as unknown as () => string)() }),
					};
				};
				return {
					marks: await Promise.all(
						marks.map(async (entry) => ({
							dataset: entry.dataset,
							recordId: entry.recordId,
							title: title(entry),
							at: entry.at.toString(),
							...(entry.state === "marked" ? await waiting(entry) : {}),
						})),
					),
					more,
				};
			},
		});

		ctx.actions.define("setExempt", {
			...declared.setExempt,
			permission: PERMISSION,
			handler: async (input, { db }) => ({
				refused: await setExempt(db, ctx.audit, { ...input, at: now() }),
			}),
		});

		ctx.actions.define("findProtocols", {
			...declared.findProtocols,
			permission: PERMISSION,
			handler: async ({ typeId, date }) => {
				const day = Temporal.PlainDate.from(date);
				const { protocols } = await ctx.asSystem(() =>
					ctx.protocols.find({
						typeId,
						dateFrom: day,
						dateTo: day,
						limit: MAX_PROTOCOLS,
					}),
				);
				return protocols.map(({ id: protocolId, slug }) => ({
					id: protocolId,
					slug,
				}));
			},
		});

		ctx.actions.define("setHold", {
			...declared.setHold,
			permission: PERMISSION,
			handler: async (input, { db, actor }) => {
				const found = await ctx.asSystem(() =>
					ctx.protocols.get(input.protocolId),
				);
				if (found === undefined) {
					return { refused: "unknown-protocol" };
				}
				return {
					refused: await setHold(db, setting, {
						...input,
						at: now(),
						createdBy: actor.id,
					}),
				};
			},
		});

		ctx.actions.define("liftHold", {
			...declared.liftHold,
			permission: PERMISSION,
			handler: async (input, { db }) => ({
				refused: await liftHold(db, lifting, input),
			}),
		});

		ctx.actions.define("runNow", {
			...declared.runNow,
			permission: PERMISSION,
			handler: async (_input, { db, actor }) => {
				await ctx.audit.write(db, { action: "run.requested" });
				await startRun(actor.id === undefined ? {} : { requestedBy: actor.id });
				return {};
			},
		});

		// -- The API of other plugins ---------------------------------------------------------------------

		const manages = async () =>
			ctx.actor().kind === "system" ||
			(await ctx.permissions.allows({ permission: PERMISSION }));
		const demand = (allowed: boolean) => {
			if (!allowed) throw new AccessDenied();
		};
		return exportsFor((caller): RetentionExports => ({
			holdSet: async ({ protocolId, reason }) => {
				demand(await manages());
				const given = v.parse(holdReason, reason);
				const found = await ctx.asSystem(() => ctx.protocols.get(protocolId));
				if (found === undefined) return { held: false };
				await ctx.db.transaction((tx) =>
					setHold(tx, setting, {
						protocolId,
						pluginId: caller,
						reason: given,
						at: now(),
						createdBy: ctx.actor().id,
					}),
				);
				return { held: true };
			},
			holdLift: async (protocolId) => {
				demand(await manages());
				const refused = await ctx.db.transaction((tx) =>
					liftHold(tx, lifting, { protocolId, pluginId: caller }),
				);
				return { lifted: refused === undefined };
			},
			isHeld: async (protocolId) => {
				demand((await manages()) || (await ctx.access.canEdit(protocolId)));
				return (await heldOf(ctx.db, [protocolId])).size > 0;
			},
		}));
	},
});
