import {
	type ActionContext,
	defineServer,
	type PluginDb,
} from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { and, asc, eq, inArray } from "drizzle-orm";
import * as v from "valibot";
import { declared } from "./actions.ts";
import { isComplete, putPiece, removeAudio } from "./audio.ts";
import { blockOf } from "./block.ts";
import { registerDatasets } from "./datasets.ts";
import { m } from "./i18n.gen.js";
import { forgetProtocol, tidy } from "./keeping.ts";
import manifest from "./manifest.ts";
import { passagesFor } from "./passages.ts";
import { PIECE_ROUTE } from "./paths.ts";
import { hears, permitsOf, writes } from "./permits.ts";
import {
	agendaOf,
	findItem,
	passageId,
	passagesOf,
	saveStart,
	startsOf,
} from "./reading.ts";
import { refusalOf } from "./refusal.ts";
import {
	confirmation,
	part,
	recording,
	service,
	type StoredService,
	suggestion,
	task,
} from "./schema.ts";
import { addressOf, createService } from "./services.ts";
import { isoOf, retryTasks, runTask, type TaskDeps } from "./tasks.ts";
import {
	BLOCK_LANG,
	PART_SECONDS,
	PARTS_MAX,
	PIECE_BYTES,
	PIECES_MAX,
	RECORDINGS_MAX,
	SERVICES_MAX,
} from "./types.ts";
import { createWork, type WorkDeps } from "./work.ts";

const PERMISSION = "tingbok:ai-assist.manage";
const PERMISSION_TYPE = "core:meeting-type.manage";
const PERMISSION_EDIT = "core:protocol.edit";

/** An action's jobs start once it has committed; a second one follows in case that took longer. */
const AFTER_COMMIT = [{ seconds: 1 }, { seconds: 20 }];
const DAY = { hours: 24 };

const SUGGESTIONS_PER_HOUR = 60;
const RECORDINGS_PER_DAY = 40;

/** Binds a sealed key to its service: copied to another one it does not open. */
const scopeOf = (id: string) => `service:${id}`;

const count = (max: number) =>
	v.pipe(
		v.string(),
		v.regex(/^\d{1,3}$/),
		v.transform(Number),
		v.maxValue(max),
	);
const piecePlace = v.object({
	protocolId: v.string(),
	recordingId: v.string(),
	part: count(PARTS_MAX - 1),
	piece: count(PIECES_MAX - 1),
});

export default defineServer({
	manifest,
	actions: declared,
	setup: (ctx) => {
		const now = () => Temporal.Now.instant();
		const keeping = () => ({ db: ctx.db, storage: ctx.storage, now });
		const permits = (db: PluginDb, typeId: string) =>
			permitsOf(ctx, db, typeId);
		const open = ({ id, secret, ...stored }: StoredService) =>
			createService(ctx.http, {
				...stored,
				secret: secret === "" ? "" : ctx.secrets.open(secret, scopeOf(id)),
			});
		const notify = (db: PluginDb, protocolId: string) =>
			ctx.live.notify(db, "changed", { protocolId });
		ctx.live.define("changed", {
			params: v.object({ protocolId: v.string() }),
			allow: ({ protocolId }) => ctx.access.canEdit(protocolId),
		});

		// -- Work that waits for a service -------------------------------------------------------------------

		// Hearing takes long, so it does not hold up the suggestions somebody waits for.
		const jobOf = (kind: string) => (kind === "hear" ? "hear" : "write");
		const enqueue: TaskDeps["enqueue"] = ({ id, kind }, at) =>
			ctx.jobs.enqueue(
				jobOf(kind),
				{ id },
				{ key: `${id}:${at.epochMilliseconds}`, startAfter: at },
			);
		/** Queues work from inside a transaction, before which the job would find nothing. */
		const enqueueAfter: TaskDeps["enqueue"] = async (work, at) => {
			for (const pause of AFTER_COMMIT) await enqueue(work, at.add(pause));
		};
		const addTask: WorkDeps["addTask"] = async (tx, values) => {
			const at = now();
			const added = await tx
				.insert(task)
				.values({ ...values, dueAt: isoOf(at) })
				.onConflictDoNothing()
				.returning({ id: task.id });
			if (added.length > 0) await enqueueAfter(values, at);
		};
		const tasks = (): TaskDeps => ({
			db: ctx.db,
			now,
			enqueue,
			notify,
			work: createWork({
				db: ctx.db,
				storage: ctx.storage,
				permitsOf: (typeId) => permits(ctx.db, typeId),
				open,
				agendaOf: (protocolId) => agendaOf(ctx, protocolId),
				addTask,
			}),
			log: (details, message) => ctx.logger.warn(details, message),
		});
		for (const name of ["hear", "write"]) {
			ctx.jobs.define<{ id: string }>(name, ({ id }) => runTask(tasks(), id));
		}

		// -- How long things are kept ------------------------------------------------------------------------

		const lookAfter = (protocolId: string) =>
			ctx.jobs.enqueue(
				"tidy",
				{ protocolId },
				{ key: protocolId, startAfter: now().add(DAY) },
			);
		ctx.jobs.define<{ protocolId: string }>("tidy", async ({ protocolId }) => {
			if (await tidy(keeping(), protocolId)) await lookAfter(protocolId);
		});
		ctx.hooks.after("protocol.publish", async ({ protocolId }) => {
			// It may be a draft again already, with a new recording.
			const protocol = await ctx.protocols.get(protocolId);
			if (protocol?.status === "published") {
				await forgetProtocol(keeping(), protocolId);
			}
		});
		ctx.hooks.after("protocol.delete", ({ protocolId }) =>
			forgetProtocol(keeping(), protocolId),
		);

		registerDatasets(ctx);

		// A PDF of a draft says too which text nobody has checked. A quote shows where it ends, also in other formats.
		ctx.hooks.wrap("export.pdf.block", async (next, { block }) => {
			const inner = (await next()) as unknown as string;
			return block === BLOCK_LANG
				? `<blockquote><p><strong>${m.block_label()}</strong></p>${inner}</blockquote>`
				: inner;
		});

		// -- The administration ------------------------------------------------------------------------------

		const allServices = (db: PluginDb): Promise<StoredService[]> =>
			db.select().from(service).orderBy(asc(service.name));

		ctx.actions.define("services", {
			...declared.services,
			permission: PERMISSION,
			// Never the key, not even sealed.
			handler: async (_input, { db }) =>
				(await allServices(db)).map(({ secret, ...stored }) => ({
					...stored,
					hasSecret: secret !== "",
				})),
		});

		ctx.actions.define("saveService", {
			...declared.saveService,
			permission: PERMISSION,
			handler: async ({ id: given, secret, dropSecret, ...form }, { db }) => {
				const all = await allServices(db);
				const stored = all.find(({ id }) => id === given);
				if (given !== undefined && stored === undefined) {
					return { problem: "gone" as const };
				}
				if (given === undefined && all.length >= SERVICES_MAX) {
					return { problem: "too-many" as const };
				}
				if (form.name === "") return { problem: "name" as const };
				if (all.some(({ id, name }) => name === form.name && id !== given)) {
					return { problem: "name-taken" as const };
				}
				const address = addressOf(form.address);
				if (address === undefined) return { problem: "address" as const };
				if (form.textModel === "" && form.speechModel === "") {
					return { problem: "model" as const };
				}
				// The stored key belongs to the earlier address, and so does what the meeting types allowed.
				const moves = stored !== undefined && stored.address !== address;
				if (moves && stored.secret !== "" && secret === "" && !dropSecret) {
					return { problem: "secret" as const };
				}
				const id =
					stored === undefined || moves ? crypto.randomUUID() : stored.id;
				const keepsSecret = secret === "" && !dropSecret && !moves;
				const values = {
					...form,
					address,
					secret: keepsSecret
						? (stored?.secret ?? "")
						: secret === ""
							? ""
							: ctx.secrets.seal(secret, scopeOf(id)),
				};
				if (stored === undefined) {
					await db.insert(service).values({ id, ...values });
				} else {
					await db
						.update(service)
						.set({ id, ...values })
						.where(eq(service.id, stored.id));
				}
				await ctx.audit.write(db, {
					action: stored === undefined ? "service.created" : "service.changed",
					subject: id,
					data: { ...form, address, newSecret: secret !== "" },
				});
				return {};
			},
		});

		ctx.actions.define("removeService", {
			...declared.removeService,
			permission: PERMISSION,
			handler: async ({ id }, { db }) => {
				const [removed] = await db
					.delete(service)
					.where(eq(service.id, id))
					.returning({ name: service.name });
				if (removed === undefined) return { removed: false };
				await ctx.audit.write(db, {
					action: "service.removed",
					subject: id,
					data: removed,
				});
				return { removed: true };
			},
		});

		ctx.actions.define("testService", {
			...declared.testService,
			permission: PERMISSION,
			handler: async ({ id }, { db }) => {
				const [found] = await db
					.select()
					.from(service)
					.where(eq(service.id, id));
				if (found === undefined) return { problem: "gone" };
				try {
					await open(found).check();
					return {};
				} catch (error) {
					return { problem: refusalOf(error).problem };
				}
			},
		});

		// -- The meeting types -------------------------------------------------------------------------------

		ctx.actions.define("typeSettings", {
			...declared.typeSettings,
			permission: PERMISSION_TYPE,
			meetingType: "typeId",
			handler: async ({ typeId }, { db }) => {
				const { notice, writer, listener, ...allowed } = await permits(
					db,
					typeId,
				);
				return {
					hasNotice: notice.text !== "",
					services: (await allServices(db)).map((stored) => ({
						id: stored.id,
						name: stored.name,
						writes: writes(stored),
						hears: hears(stored),
						allowsInternal: stored.allowsInternal,
					})),
					textService: writer?.id ?? "",
					textInternal: allowed.writesInternal,
					speechService: listener?.id ?? "",
					instructions: allowed.instructions,
				};
			},
		});

		ctx.actions.define("saveTypeSettings", {
			...declared.saveTypeSettings,
			permission: PERMISSION_TYPE,
			meetingType: "typeId",
			handler: async ({ typeId, ...form }, { db }) => {
				const all = await allServices(db);
				const writer = all.find(({ id }) => id === form.textService);
				const listener = all.find(({ id }) => id === form.speechService);
				const isPossible =
					(form.textService === "" || (writer && writes(writer))) &&
					(form.speechService === "" || (listener && hears(listener))) &&
					(!form.textInternal || writer?.allowsInternal);
				if (!isPossible) return { saved: false };
				await ctx.settings.type(typeId).set(form);
				await ctx.audit.write(db, {
					action: "type-settings.saved",
					subject: typeId,
					data: form,
				});
				return { saved: true };
			},
		});

		// -- A protocol --------------------------------------------------------------------------------------

		/** The protocol and what its type allows. `isOpen` is false once it is published. */
		const protocolOf = async (db: PluginDb, protocolId: string) => {
			const protocol = (await ctx.protocols.get(protocolId))!;
			return {
				...protocol,
				isOpen: !["publishing", "published"].includes(protocol.status),
				permits: await permits(db, protocol.typeId),
			};
		};
		const recordingsOf = (db: PluginDb, protocolId: string) =>
			db
				.select()
				.from(recording)
				.where(eq(recording.protocolId, protocolId))
				.orderBy(asc(recording.createdAt), asc(recording.id));
		const partsOf = (db: PluginDb, ids: string[]) =>
			db.select().from(part).where(inArray(part.recordingId, ids));
		const missingOf = (
			{ id, parts }: { id: string; parts: number },
			stored: Awaited<ReturnType<typeof partsOf>>,
		) => {
			const there = new Set(
				stored
					.filter(({ recordingId }) => recordingId === id)
					.map(({ number }) => number),
			);
			return Array.from({ length: parts }, (_, number) => number).filter(
				(number) => !there.has(number),
			);
		};

		ctx.actions.define("panel", {
			...declared.panel,
			permission: PERMISSION_EDIT,
			protocol: "protocolId",
			handler: async ({ protocolId }, { db }) => {
				const { permits: allows, isOpen } = await protocolOf(db, protocolId);
				const recordings = await recordingsOf(db, protocolId);
				const parts = await partsOf(
					db,
					recordings.map(({ id }) => id),
				);
				const work = await db
					.select()
					.from(task)
					.where(eq(task.protocolId, protocolId));
				const items = await agendaOf(ctx, protocolId);
				const passages = await passagesOf(db, protocolId);
				const starts = await startsOf(db, { protocolId, items, passages });
				const suggestions = await db
					.select()
					.from(suggestion)
					.where(eq(suggestion.protocolId, protocolId));
				return {
					writes: isOpen && allows.writer !== undefined,
					writesInternal: isOpen && allows.writesInternal,
					hears: isOpen && allows.listener !== undefined,
					notice: allows.notice,
					recordings: recordings.map((entry) => {
						const own = work.filter(
							({ recordingId }) => recordingId === entry.id,
						);
						const failed = own.find(
							({ kind, isFailed }) => kind === "hear" && isFailed,
						);
						const assigns = own.find(({ kind }) => kind === "assign");
						return {
							id: entry.id,
							name: entry.name,
							parts: entry.parts,
							missing: missingOf(entry, parts),
							heard: parts.filter(
								({ recordingId, isHeard }) =>
									recordingId === entry.id && isHeard,
							).length,
							...(failed === undefined ? {} : { failed: failed.lastError! }),
							...(assigns === undefined
								? {}
								: {
										assigning: assigns.isFailed
											? ("failed" as const)
											: ("waiting" as const),
									}),
						};
					}),
					passages: passages.map((entry) => ({
						id: passageId(entry),
						recordingId: entry.recordingId,
						at: entry.at,
						text: entry.text,
					})),
					items: items.map((item) => {
						const at = starts.get(item.anchor);
						const suggested = suggestions.find(
							(entry) => findItem(items, entry) === item,
						);
						const waits = work.find(
							({ suggestionId }) => suggestionId === suggested?.id,
						);
						return {
							anchor: item.anchor,
							title: item.title,
							internal: item.internal,
							...(at === undefined ? {} : { start: passageId(passages[at]!) }),
							...(suggested === undefined
								? {}
								: {
										suggestion: {
											id: suggested.id,
											source: suggested.source,
											text: suggested.text,
											state:
												waits === undefined
													? ("ready" as const)
													: waits.isFailed
														? ("failed" as const)
														: ("writing" as const),
											...(waits?.isFailed
												? { lastError: waits.lastError! }
												: {}),
										},
									}),
						};
					}),
				};
			},
		});

		ctx.actions.define("confirmNotice", {
			...declared.confirmNotice,
			permission: PERMISSION_EDIT,
			protocol: "protocolId",
			handler: async ({ protocolId, notice }, { db, actor }) => {
				const { permits: allows } = await protocolOf(db, protocolId);
				if (allows.notice.hash !== notice) {
					return { problem: "notice" as const };
				}
				const values = { notice, at: isoOf(now()) };
				await db
					.insert(confirmation)
					.values({ userId: actor.id!, ...values })
					.onConflictDoUpdate({ target: confirmation.userId, set: values });
				return {};
			},
		});

		ctx.actions.define("startRecording", {
			...declared.startRecording,
			permission: PERMISSION_EDIT,
			protocol: "protocolId",
			handler: async (
				{ protocolId, name, size, seconds, notice },
				{ db, actor },
			) => {
				const {
					permits: allows,
					isOpen,
					typeId,
				} = await protocolOf(db, protocolId);
				if (!isOpen) return { problem: "published" as const };
				if (allows.listener === undefined) {
					return { problem: "not-allowed" as const };
				}
				if (allows.notice.hash !== notice) {
					return { problem: "notice" as const };
				}
				const confirmed = (id: string) =>
					// The proof stays in the audit log when the recording is long gone.
					ctx.audit.write(db, {
						action: "recording.consent-confirmed",
						subject: protocolId,
						data: { recording: id, seconds, notice },
					});
				const there = await recordingsOf(db, protocolId);
				const stored = await partsOf(
					db,
					there.map(({ id }) => id),
				);
				const begun = there.find(
					(entry) =>
						entry.name === name &&
						entry.size === String(size) &&
						entry.seconds === seconds &&
						missingOf(entry, stored).length > 0,
				);
				if (begun !== undefined) {
					await confirmed(begun.id);
					return { id: begun.id, missing: missingOf(begun, stored) };
				}
				const parts = Math.ceil(seconds / PART_SECONDS);
				if (there.length >= RECORDINGS_MAX || parts > PARTS_MAX) {
					return { problem: "too-many" as const };
				}
				const { allowed } = await ctx.rateLimit.consume({
					key: `recordings:${actor.id}`,
					limit: RECORDINGS_PER_DAY,
					windowSeconds: 86_400,
				});
				if (!allowed) return { problem: "limit" as const };
				const entry = { id: crypto.randomUUID(), parts };
				await db.insert(recording).values({
					...entry,
					...{ protocolId, typeId, name, seconds },
					size: String(size),
					userId: actor.id!,
					createdAt: isoOf(now()),
				});
				await confirmed(entry.id);
				await lookAfter(protocolId);
				await notify(db, protocolId);
				return { id: entry.id, missing: missingOf(entry, []) };
			},
		});

		/** A recording that still takes parts. */
		const openRecording = async (
			db: PluginDb,
			{ protocolId, recordingId }: { protocolId: string; recordingId: string },
		) => {
			const [found] = await db
				.select()
				.from(recording)
				.where(
					and(
						eq(recording.id, recordingId),
						eq(recording.protocolId, protocolId),
					),
				);
			if (found === undefined) return undefined;
			const { isOpen, permits: allows } = await protocolOf(db, protocolId);
			return isOpen && allows.listener !== undefined ? found : undefined;
		};

		ctx.routes.add({
			method: "PUT",
			path: PIECE_ROUTE,
			permission: PERMISSION_EDIT,
			resource: ({ protocolId }) => ({ protocolId: protocolId! }),
			body: "raw",
			maxBytes: PIECE_BYTES,
			handler: async (bytes, { db, params }) => {
				const parsed = v.safeParse(piecePlace, params);
				if (!parsed.success) return new Response(null, { status: 404 });
				const place = parsed.output;
				const found = await openRecording(db, place);
				if (found === undefined || place.part >= found.parts) {
					return new Response(null, { status: 404 });
				}
				const [there] = await db
					.select({ number: part.number })
					.from(part)
					.where(
						and(eq(part.recordingId, found.id), eq(part.number, place.part)),
					);
				// Another window of the same upload was faster.
				if (there !== undefined) return undefined;
				await putPiece(ctx.storage, place, bytes);
				// Somebody may have deleted the recording at this very moment.
				if ((await openRecording(db, place)) === undefined) {
					await removeAudio(ctx.storage, {
						protocolId: place.protocolId,
						recordingId: place.recordingId,
					});
					return new Response(null, { status: 404 });
				}
				return undefined;
			},
		});

		ctx.actions.define("finishPart", {
			...declared.finishPart,
			permission: PERMISSION_EDIT,
			protocol: "protocolId",
			handler: async (
				{ protocolId, recordingId, part: number, pieces, type },
				{ db },
			) => {
				const place = { protocolId, recordingId, part: number };
				const found = await openRecording(db, place);
				if (found === undefined || number >= found.parts) {
					return { finished: false };
				}
				const [there] = await db
					.select({ number: part.number })
					.from(part)
					.where(
						and(eq(part.recordingId, recordingId), eq(part.number, number)),
					);
				if (there !== undefined) return { finished: true };
				if (!(await isComplete(ctx.storage, place, pieces))) {
					// Whatever is there may be of an earlier attempt with another length.
					await removeAudio(ctx.storage, place);
					return { finished: false };
				}
				await db
					.insert(part)
					.values({ recordingId, number, pieces, type })
					.onConflictDoNothing();
				await addTask(db, {
					id: `hear:${recordingId}:${number}`,
					kind: "hear",
					protocolId,
					recordingId,
					part: number,
				});
				await notify(db, protocolId);
				return { finished: true };
			},
		});

		ctx.actions.define("removeRecording", {
			...declared.removeRecording,
			permission: PERMISSION_EDIT,
			protocol: "protocolId",
			handler: async ({ protocolId, recordingId }, { db }) => {
				const removed = await db
					.delete(recording)
					.where(
						and(
							eq(recording.id, recordingId),
							eq(recording.protocolId, protocolId),
						),
					)
					.returning({ id: recording.id });
				if (removed.length === 0) return { removed: false };
				await removeAudio(ctx.storage, { protocolId, recordingId });
				await ctx.audit.write(db, {
					action: "recording.removed",
					subject: protocolId,
					data: { recording: recordingId },
				});
				await notify(db, protocolId);
				return { removed: true };
			},
		});

		ctx.actions.define("retry", {
			...declared.retry,
			permission: PERMISSION_EDIT,
			protocol: "protocolId",
			handler: async (input, { db }) => {
				const queued = await retryTasks(
					{ db, now, enqueue: enqueueAfter },
					input,
				);
				await notify(db, input.protocolId);
				return { queued };
			},
		});

		ctx.actions.define("setStart", {
			...declared.setStart,
			permission: PERMISSION_EDIT,
			protocol: "protocolId",
			handler: async ({ protocolId, anchor, passage }, { db }) => {
				const items = await agendaOf(ctx, protocolId);
				const item = items.find((entry) => entry.anchor === anchor);
				const at = (await passagesOf(db, protocolId)).find(
					(entry) => passageId(entry) === passage,
				);
				if (item === undefined || (passage !== null && at === undefined)) {
					return { saved: false };
				}
				await saveStart(db, { protocolId, item, items, at });
				await notify(db, protocolId);
				return { saved: true };
			},
		});

		const hasConfirmed = async (
			{ db, actor }: ActionContext,
			notice: string,
		) => {
			const [found] = await db
				.select()
				.from(confirmation)
				.where(eq(confirmation.userId, actor.id!));
			return found?.notice === notice;
		};

		ctx.actions.define("suggest", {
			...declared.suggest,
			permission: PERMISSION_EDIT,
			protocol: "protocolId",
			handler: async ({ protocolId, anchor }, action) => {
				const { db, actor } = action;
				const {
					permits: allows,
					isOpen,
					typeId,
				} = await protocolOf(db, protocolId);
				if (!isOpen) return { problem: "published" as const };
				const items = await agendaOf(ctx, protocolId);
				const item = items.find((entry) => entry.anchor === anchor);
				if (item === undefined) return { problem: "item" as const };
				if (
					allows.writer === undefined ||
					(item.internal && !allows.writesInternal)
				) {
					return { problem: "not-allowed" as const };
				}
				if (!(await hasConfirmed(action, allows.notice.hash))) {
					return { problem: "notice" as const };
				}
				const passages = await passagesOf(db, protocolId);
				const starts = await startsOf(db, { protocolId, items, passages });
				// A transcript is internal. Where that is not allowed, the notes have to do.
				const isTranscript =
					allows.writesInternal &&
					passagesFor(anchor, { starts, passages }).length > 0;
				if (!isTranscript && item.notes === "") {
					return { problem: "empty" as const };
				}
				const { allowed } = await ctx.rateLimit.consume({
					key: `suggestions:${actor.id}`,
					limit: SUGGESTIONS_PER_HOUR,
					windowSeconds: 3600,
				});
				if (!allowed) return { problem: "limit" as const };
				const earlier = await db
					.select()
					.from(suggestion)
					.where(eq(suggestion.protocolId, protocolId));
				await db.delete(suggestion).where(
					inArray(
						suggestion.id,
						earlier
							.filter(
								(entry) =>
									entry.anchor === anchor || findItem(items, entry) === item,
							)
							.map(({ id }) => id),
					),
				);
				const id = crypto.randomUUID();
				const source = isTranscript ? "transcript" : "notes";
				await db.insert(suggestion).values({
					...{ id, protocolId, typeId, anchor, source },
					title: item.publicTitle,
					userId: actor.id!,
					createdAt: isoOf(now()),
				});
				await addTask(db, {
					...{ id: `write:${id}`, kind: "write", protocolId },
					suggestionId: id,
				});
				await ctx.audit.write(db, {
					action: "suggestion.requested",
					subject: protocolId,
					data: { service: allows.writer.name, source },
				});
				await lookAfter(protocolId);
				await notify(db, protocolId);
				return {};
			},
		});

		/** Takes a suggestion away. Answers with it. */
		const take = async (
			db: PluginDb,
			{ protocolId, id }: { protocolId: string; id: string },
		) => {
			const [taken] = await db
				.delete(suggestion)
				.where(
					and(eq(suggestion.id, id), eq(suggestion.protocolId, protocolId)),
				)
				.returning();
			if (taken !== undefined) await notify(db, protocolId);
			return taken;
		};

		ctx.actions.define("accept", {
			...declared.accept,
			permission: PERMISSION_EDIT,
			protocol: "protocolId",
			handler: async ({ protocolId, id }, { db }) => {
				const [found] = await db
					.select()
					.from(suggestion)
					.leftJoin(task, eq(task.suggestionId, suggestion.id))
					.where(
						and(eq(suggestion.id, id), eq(suggestion.protocolId, protocolId)),
					)
					// Of two clicks the second one waits here, and then finds nothing.
					.for("update", { of: suggestion });
				if (found === undefined || found.task !== null) {
					return { problem: "gone" as const };
				}
				const items = await agendaOf(ctx, protocolId);
				const { source, text } = found.suggestion;
				const item = findItem(items, found.suggestion);
				if (item === undefined) return { problem: "item" as const };
				// When the text cannot be written, the suggestion stays.
				await take(db, { protocolId, id });
				await ctx.protocols.appendToItem({
					protocolId,
					anchor: item.anchor,
					markdown: blockOf(id, source, text),
				});
				await ctx.audit.write(db, {
					action: "suggestion.accepted",
					subject: protocolId,
				});
				return {};
			},
		});

		ctx.actions.define("discard", {
			...declared.discard,
			permission: PERMISSION_EDIT,
			protocol: "protocolId",
			handler: async (input, { db }) => ({
				discarded: (await take(db, input)) !== undefined,
			}),
		});

		ctx.actions.define("check", {
			...declared.check,
			permission: PERMISSION_EDIT,
			protocol: "protocolId",
			handler: async ({ protocolId, ref }, { db }) => {
				const { changed } = await ctx.protocols.edit({
					protocolId,
					change: (draft) => {
						const block = draft
							.blocks(BLOCK_LANG)
							.find(({ data }) => data["ref"] === ref);
						if (block !== undefined) {
							draft.replaceBlock(block.position, block.body.trim());
						}
					},
				});
				if (changed) {
					await ctx.audit.write(db, {
						action: "text.checked",
						subject: protocolId,
					});
				}
				return { checked: changed };
			},
		});
	},
});
