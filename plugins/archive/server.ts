import {
	defineServer,
	type PluginDb,
	type ProtocolSummary,
} from "@tingbok/plugin-sdk";
import type {} from "@tingbok/plugin-sdk/builtin/meetings";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { and, asc, count, desc, eq, inArray, ne } from "drizzle-orm";
import * as v from "valibot";
import { declared } from "./actions.ts";
import { createFiles } from "./files.ts";
import { createWarning, PERMISSION } from "./mails.ts";
import manifest, { typeSettings } from "./manifest.ts";
import { isPattern } from "./patterns.ts";
import { refusalOf } from "./refusal.ts";
import { type Target, target, type Upload, upload } from "./schema.ts";
import { type Access, addressOf, serviceOf } from "./services.ts";
import { wallTime } from "./times.ts";
import { type Moment, type Subscription, TARGETS_MAX } from "./types.ts";
import {
	dropWaiting,
	forgetProtocol,
	forgetTarget,
	isoOf,
	queueFile,
	retryFailed,
	sendFile,
	type UploadDeps,
} from "./uploads.ts";

const PERMISSION_TYPE = "core:meeting-type.manage";
const PERMISSION_EDIT = "core:protocol.edit";

const LIST_ROWS = 100;
/** How many protocols are read at a time. */
const PAGE = 100;

/** Longer than an action takes to commit. */
const AFTER_COMMIT = { seconds: 5 };

/** Binds a sealed secret to its target: copied to another one it does not open. */
const scopeOf = (id: string) => `target:${id}`;

/** Whether a file is the one a target gets. The approval changes nothing about the file; signatures give another. */
const isFor = (row: Upload, to: Target, moment: Moment): boolean =>
	row.targetId === to.id &&
	row.version === to.version &&
	(row.moment === "signed") === (moment === "signed");

export default defineServer({
	manifest,
	actions: declared,
	setup: (ctx) => {
		const now = () => Temporal.Now.instant();
		const files = createFiles(ctx);
		const warn = createWarning(ctx);

		const typeName = async (typeId: string) =>
			(await ctx.protocols.getType(typeId))!.name;
		const open = ({ id, kind, address, login, secret }: Target): Access => ({
			kind,
			address,
			login,
			secret: ctx.secrets.open(secret, scopeOf(id)),
		});
		// An action passes the connection of its transaction: a second one from the small pool might never come. Its jobs
		// start a little later, because before the commit they would find nothing to send.
		const uploads = (db: PluginDb = ctx.db): UploadDeps => ({
			db,
			now,
			newId: () => crypto.randomUUID(),
			http: ctx.http,
			files,
			protocolOf: (id) => ctx.protocols.get(id),
			typeName,
			open,
			enqueue: (id, at) =>
				ctx.jobs.enqueue(
					"send",
					{ id },
					{
						key: `${id}:${at.epochMilliseconds}`,
						startAfter: db === ctx.db ? at : at.add(AFTER_COMMIT),
					},
				),
			warn,
			log: (details, message) => ctx.logger.warn(details, message),
		});
		ctx.jobs.define<{ id: string }>("send", ({ id }) =>
			sendFile(uploads(), id),
		);

		const allTargets = (db: PluginDb): Promise<Target[]> =>
			db.select().from(target).orderBy(asc(target.name));

		/** Where the protocols of a type go. A target that was removed is left out. */
		const subscriptionsOf = async (db: PluginDb, typeId: string) => {
			const { targets } = v.parse(
				typeSettings,
				await ctx.settings.type(typeId).get(),
			);
			const known = await allTargets(db);
			return targets.flatMap(({ target: id, moment }) => {
				const to = known.find((entry) => entry.id === id);
				return to === undefined ? [] : [{ to, moment }];
			});
		};

		/** Queues a protocol for the targets of its type, or for those that wait for a moment. Answers for how many. */
		const archive = async (
			db: PluginDb,
			protocol: ProtocolSummary,
			{ moment, again = false }: { moment?: Moment; again?: boolean } = {},
		): Promise<number> => {
			let queued = 0;
			for (const entry of await subscriptionsOf(db, protocol.typeId)) {
				if (moment !== undefined && entry.moment !== moment) continue;
				if (await queueFile(uploads(db), { ...entry, protocol, again })) {
					queued += 1;
				}
			}
			return queued;
		};

		// -- What happens by itself --------------------------------------------------------------------------

		const arrived = async (protocolId: string, moment: Moment) => {
			const protocol = await ctx.protocols.get(protocolId);
			if (protocol !== undefined) await archive(ctx.db, protocol, { moment });
		};
		ctx.hooks.after("protocol.publish", ({ protocolId }) =>
			arrived(protocolId, "published"),
		);
		ctx.hooks.after(
			"builtin:meetings/protocol.approval-changed",
			({ protocolId }) => arrived(protocolId, "approved"),
		);
		ctx.hooks.after("tingbok:signatures/protocol.signed", ({ protocolId }) =>
			arrived(protocolId, "signed"),
		);
		ctx.hooks.after("protocol.unpublish", async ({ protocolId }) => {
			// It may be published again already.
			const protocol = await ctx.protocols.get(protocolId);
			if (protocol?.status !== "published") {
				await dropWaiting(ctx.db, protocolId);
			}
		});
		ctx.hooks.after("protocol.delete", async ({ protocolId }) => {
			await forgetProtocol(ctx.db, protocolId);
		});

		// -- Earlier protocols -------------------------------------------------------------------------------

		/** The published protocols of a type that are not in all of its targets yet, though their moment has come. */
		async function* missingOf(db: PluginDb, typeId: string) {
			const subscriptions = await subscriptionsOf(db, typeId);
			if (subscriptions.length === 0) return;
			let after: string | undefined;
			do {
				const { protocols, next } = await ctx.protocols.find({
					typeId,
					status: "published",
					limit: PAGE,
					...(after === undefined ? {} : { after }),
				});
				after = next;
				const there = await db
					.select()
					.from(upload)
					.where(
						inArray(
							upload.protocolId,
							protocols.map(({ id }) => id),
						),
					);
				for (const protocol of protocols) {
					const publishedAt = isoOf(protocol.publishedAt!);
					for (const { to, moment } of subscriptions) {
						const isThere = there.some(
							(row) =>
								row.protocolId === protocol.id &&
								row.publishedAt === publishedAt &&
								row.state !== "failed" &&
								isFor(row, to, moment),
						);
						if (!isThere && (await files.isReached(protocol.id, moment))) {
							yield protocol;
							break;
						}
					}
				}
			} while (after !== undefined);
		}
		const countMissing = (db: PluginDb, typeId: string): Promise<number> =>
			ctx.asSystem(async () => {
				const missing = await Array.fromAsync(missingOf(db, typeId));
				return missing.length;
			});

		ctx.jobs.define<{ typeId: string }>("send-earlier", async ({ typeId }) => {
			for await (const protocol of missingOf(ctx.db, typeId)) {
				await archive(ctx.db, protocol);
			}
		});

		// -- The administration ------------------------------------------------------------------------------

		ctx.actions.define("targets", {
			...declared.targets,
			permission: PERMISSION,
			handler: async (_input, { db }) => {
				const rows = await db
					.select({
						targetId: upload.targetId,
						state: upload.state,
						files: count(),
					})
					.from(upload)
					.where(ne(upload.state, "sent"))
					.groupBy(upload.targetId, upload.state);
				const filesOf = (id: string, state: string) =>
					rows.find((row) => row.targetId === id && row.state === state)
						?.files ?? 0;
				return (await allTargets(db)).map((stored) => {
					// Never the secret, not even sealed.
					const { id, name, kind, address, login, version } = stored;
					const { correction, folder, file, tags } = stored;
					const { correspondent, documentType } = stored;
					return {
						...{ id, name, kind, address, login, version, correction },
						...{ folder, file, tags, correspondent, documentType },
						waiting: filesOf(id, "queued"),
						failed: filesOf(id, "failed"),
					};
				});
			},
		});

		ctx.actions.define("saveTarget", {
			...declared.saveTarget,
			permission: PERMISSION,
			handler: async ({ id: given, secret, ...form }, { db }) => {
				const all = await allTargets(db);
				const stored = all.find(({ id }) => id === given);
				if (given !== undefined && stored === undefined) {
					return { problem: "gone" as const };
				}
				if (given === undefined && all.length >= TARGETS_MAX) {
					return { problem: "too-many" as const };
				}
				if (form.name === "") return { problem: "name" as const };
				if (all.some(({ id, name }) => name === form.name && id !== given)) {
					return { problem: "name-taken" as const };
				}
				const address = addressOf(form.address);
				if (address === undefined) return { problem: "address" as const };
				// Another place needs its secret again: the stored one belongs to the earlier service.
				const moves =
					stored !== undefined &&
					(stored.kind !== form.kind || stored.address !== address);
				if (secret === "" && (stored === undefined || moves)) {
					return { problem: "secret" as const };
				}
				const isWebdav = form.kind === "webdav";
				const tags = form.tags.filter((tag) => tag !== "");
				if (
					form.file === "" ||
					![
						form.folder,
						form.file,
						form.correspondent,
						form.documentType,
						...tags,
					].every(isPattern)
				) {
					return { problem: "pattern" as const };
				}
				const id = stored?.id ?? crypto.randomUUID();
				const values = {
					...form,
					address,
					login: isWebdav ? form.login : "",
					folder: isWebdav ? form.folder : "",
					tags: isWebdav ? [] : tags,
					correspondent: isWebdav ? "" : form.correspondent,
					documentType: isWebdav ? "" : form.documentType,
					secret:
						secret === ""
							? stored!.secret
							: ctx.secrets.seal(secret, scopeOf(id)),
				};
				await db
					.insert(target)
					.values({ id, ...values })
					.onConflictDoUpdate({ target: target.id, set: values });
				// In another place there is nothing yet.
				if (moves) await forgetTarget(db, id);
				await ctx.audit.write(db, {
					action: stored === undefined ? "target.created" : "target.changed",
					subject: id,
					data: { ...form, address, newSecret: secret !== "" },
				});
				return {};
			},
		});

		ctx.actions.define("removeTarget", {
			...declared.removeTarget,
			permission: PERMISSION,
			handler: async ({ id }, { db }) => {
				const [removed] = await db
					.delete(target)
					.where(eq(target.id, id))
					.returning({ name: target.name });
				if (removed === undefined) return { removed: false };
				await ctx.audit.write(db, {
					action: "target.removed",
					subject: id,
					data: removed,
				});
				return { removed: true };
			},
		});

		ctx.actions.define("testTarget", {
			...declared.testTarget,
			permission: PERMISSION,
			handler: async ({ id }, { db }) => {
				const [found] = await db.select().from(target).where(eq(target.id, id));
				if (found === undefined) return { problem: "gone" };
				try {
					await serviceOf(ctx.http, open(found)).check();
					return {};
				} catch (error) {
					return { problem: refusalOf(error).problem };
				}
			},
		});

		ctx.actions.define("unsent", {
			...declared.unsent,
			permission: PERMISSION,
			handler: async (_input, { db }) => {
				const rows = await db
					.select({ row: upload, name: target.name })
					.from(upload)
					.innerJoin(target, eq(target.id, upload.targetId))
					.where(ne(upload.state, "sent"))
					.orderBy(desc(upload.createdAt), desc(upload.id))
					.limit(LIST_ROWS);
				return Promise.all(
					rows.map(async ({ row, name }) => {
						// Whoever manages the archive may not read every meeting type.
						const protocol = await ctx.protocols.get(row.protocolId);
						return {
							id: row.id,
							target: name,
							...(protocol === undefined
								? {}
								: {
										protocol: {
											slug: protocol.slug,
											type: await typeName(protocol.typeId),
											date: Temporal.PlainDate.from(protocol.date).toString(),
										},
									}),
							state: row.state,
							attempts: row.attempts,
							lastError: row.lastError,
							createdAt: row.createdAt,
						};
					}),
				);
			},
		});

		ctx.actions.define("retry", {
			...declared.retry,
			permission: PERMISSION,
			handler: async ({ id }, { db }) => ({
				queued: await retryFailed(uploads(db), id),
			}),
		});

		// -- The meeting types -------------------------------------------------------------------------------

		ctx.actions.define("typeSettings", {
			...declared.typeSettings,
			permission: PERMISSION_TYPE,
			meetingType: "typeId",
			handler: async ({ typeId }, { db }) => ({
				choices: (await allTargets(db)).map(({ id, name, version }) => ({
					id,
					name,
					version,
				})),
				moments: files.available(),
				targets: (await subscriptionsOf(db, typeId)).map(({ to, moment }) => ({
					target: to.id,
					moment,
				})),
				missing: await countMissing(db, typeId),
			}),
		});

		ctx.actions.define("saveTypeSettings", {
			...declared.saveTypeSettings,
			permission: PERMISSION_TYPE,
			meetingType: "typeId",
			handler: async ({ typeId, targets }, { db }) => {
				const known = new Set((await allTargets(db)).map(({ id }) => id));
				const chosen = targets.map((entry: Subscription) => entry.target);
				if (
					new Set(chosen).size !== chosen.length ||
					!chosen.every((id) => known.has(id))
				) {
					return { saved: false, missing: 0 };
				}
				await ctx.settings.type(typeId).set({ targets });
				await ctx.audit.write(db, {
					action: "type-settings.saved",
					subject: typeId,
					data: { targets },
				});
				return { saved: true, missing: await countMissing(db, typeId) };
			},
		});

		ctx.actions.define("sendEarlier", {
			...declared.sendEarlier,
			permission: PERMISSION_TYPE,
			meetingType: "typeId",
			handler: async ({ typeId }, { db }) => {
				const missing = await countMissing(db, typeId);
				if (missing > 0) {
					await ctx.jobs.enqueue("send-earlier", { typeId }, { key: typeId });
					await ctx.audit.write(db, {
						action: "earlier.sent",
						subject: typeId,
						data: { missing },
					});
				}
				return { missing };
			},
		});

		// -- A protocol --------------------------------------------------------------------------------------

		ctx.actions.define("panel", {
			...declared.panel,
			permission: PERMISSION_EDIT,
			protocol: "protocolId",
			handler: async ({ protocolId }, { db }) => {
				const protocol = await ctx.protocols.get(protocolId);
				if (protocol?.status !== "published") return { targets: [] };
				const { typeId, publishedAt } = protocol;
				const rows = await db
					.select()
					.from(upload)
					.where(
						and(
							eq(upload.protocolId, protocolId),
							eq(upload.publishedAt, isoOf(publishedAt!)),
						),
					)
					.orderBy(desc(upload.createdAt), desc(upload.id));
				const timeZone = await ctx.time.getTimezone({ protocolId, typeId });
				const targets = [];
				for (const { to, moment } of await subscriptionsOf(db, typeId)) {
					const row = rows.find((entry) => isFor(entry, to, moment));
					targets.push({
						id: to.id,
						name: to.name,
						moment,
						isReached: await files.isReached(protocolId, moment),
						...(row === undefined ? {} : { state: row.state }),
						...(row?.state === "sent"
							? { sentAt: wallTime(row.sentAt!, timeZone) }
							: {}),
						...(row?.lastError ? { lastError: row.lastError } : {}),
					});
				}
				return { targets };
			},
		});

		ctx.actions.define("send", {
			...declared.send,
			permission: PERMISSION_EDIT,
			protocol: "protocolId",
			handler: async ({ protocolId }, { db }) => {
				// An editor may not read the internal parts that a target gets; the administrators decided about it.
				const queued = await ctx.asSystem(async () => {
					const protocol = await ctx.protocols.get(protocolId);
					return protocol === undefined
						? 0
						: archive(db, protocol, { again: true });
				});
				if (queued > 0) {
					await ctx.audit.write(db, {
						action: "protocol.sent",
						subject: protocolId,
					});
				}
				return { queued };
			},
		});
	},
});
