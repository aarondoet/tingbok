import {
	defineServer,
	type PluginDb,
	type ProtocolSummary,
} from "@tingbok/plugin-sdk";
import type {} from "@tingbok/plugin-sdk/builtin/mail";
import type {} from "@tingbok/plugin-sdk/builtin/meetings";
import type {} from "@tingbok/plugin-sdk/builtin/people";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { and, eq, isNull } from "drizzle-orm";
import * as v from "valibot";
import { declared } from "./actions.ts";
import { signatureBadges, voidBadge } from "./badges.ts";
import { createCopies, removeCopies, SignedFileError } from "./copies.ts";
import { registerDatasets } from "./datasets.ts";
import { m } from "./i18n.gen.js";
import { createMails } from "./mails.ts";
import manifest from "./manifest.ts";
import { createReading } from "./reading.ts";
import { createRequests } from "./requests.ts";
import { type Request, request, signature, typeSettings } from "./schema.ts";
import { createSigning } from "./signing.ts";
import { instantText, remindAt } from "./times.ts";
import { LEVELS, type SignaturesExports, VERSIONS } from "./types.ts";

const PERMISSION_READ = "tingbok:signatures.read";
const PERMISSION_SIGN = "tingbok:signatures.sign";
const PERMISSION_EDIT = "core:protocol.edit";
const PERMISSION_TYPE = "core:meeting-type.manage";
const SETTINGS_TOPIC = "settings";
/** After how many days a new meeting type reminds of a missing signature. */
const REMIND_DAYS = 7;

/** An answer without a file: a sentence for the person who followed the link. */
const sentence = (status: number, text: string): Response =>
	new Response(`${text}\n`, {
		status,
		headers: {
			"content-type": "text/plain; charset=utf-8",
			"cache-control": "no-store",
		},
	});

export default defineServer({
	manifest,
	actions: declared,
	pages: {
		"/": { load: "waiting", initial: "waiting" },
		"/protocol": { load: "details" },
	},
	setup: (ctx): SignaturesExports => {
		const now = () => Temporal.Now.instant();
		// A required dependency: it runs whenever this plugin does.
		const people = () => ctx.plugins.get("builtin:people")!;

		const ofProtocol = v.object({ protocolId: v.string(), typeId: v.string() });
		const requested = ctx.events.define("signatures.requested", ofProtocol);
		const completed = ctx.events.define("protocol.signed", ofProtocol);
		const changed = ctx.events.define(
			"settings.changed",
			v.object({ typeId: v.string() }),
		);

		const requests = createRequests(ctx, { now, requested });
		const signing = createSigning(ctx, { requests, now, completed });
		const reading = createReading(ctx, { requests, signing });
		const copies = createCopies(ctx, requests);
		const mails = createMails(ctx, { requests, signing });
		registerDatasets(ctx.datasets, ctx.storage);

		// -- What happens by itself --------------------------------------------------------------------------

		const settle = (protocolId: string, begin: "never" | "new" = "never") =>
			ctx.db.transaction((tx) => requests.settle(tx, protocolId, { begin }));

		/** Tells the signers of a protocol that can be signed. */
		const notify = async (protocolId: string) => {
			const row = await settle(protocolId);
			if (row === undefined || row.openedAt === null || row.signedAt !== null) {
				return;
			}
			const { slug } = (await ctx.protocols.get(protocolId))!;
			await mails.send("requested", row, slug);
			const settings = await requests.settingsOf(ctx.db, row.typeId);
			const days = settings?.remindDays ?? 0;
			const at = remindAt(row.openedAt, days, await reading.zoneOf(row));
			if (days > 0 && Temporal.Instant.compare(at, now()) > 0) {
				await ctx.jobs.enqueue(
					"remind",
					{ protocolId, requestId: row.id },
					{ key: row.id, startAfter: at },
				);
			}
		};

		ctx.jobs.define<{ protocolId: string; requestId: string }>(
			"remind",
			async ({ protocolId, requestId }) => {
				const row = await settle(protocolId);
				if (row?.id !== requestId || row.signedAt !== null) return;
				// The approval of the minutes can have been taken back.
				if (!(await requests.isApproved(row))) return;
				const { slug } = (await ctx.protocols.get(protocolId))!;
				await mails.send("reminder", row, slug);
			},
		);

		ctx.hooks.after("protocol.publish", async ({ protocolId }) => {
			await settle(protocolId, "new");
		});
		ctx.hooks.after("protocol.unpublish", async ({ protocolId }) => {
			await settle(protocolId);
		});
		ctx.hooks.after("protocol.delete", async ({ protocolId }) => {
			await settle(protocolId);
		});
		ctx.hooks.after(
			"builtin:meetings/protocol.approval-changed",
			async ({ protocolId }) => {
				await settle(protocolId);
			},
		);
		ctx.hooks.after(
			"tingbok:signatures/signatures.requested",
			({ protocolId }) => notify(protocolId),
		);
		ctx.hooks.after(
			"tingbok:signatures/settings.changed",
			async ({ typeId }) => {
				const protocols = await ctx.db.transaction((tx) =>
					requests.adopt(tx, typeId),
				);
				for (const protocolId of protocols) await notify(protocolId);
			},
		);
		ctx.hooks.after(
			"tingbok:signatures/protocol.signed",
			async ({ protocolId }) => {
				const row = await requests.active(ctx.db, protocolId);
				if (row === undefined) return;
				await ctx.jobs.cancel("remind", { key: row.id });
				for (const version of VERSIONS) {
					await ctx.db.transaction((tx) => copies.copyOf(tx, row, version));
				}
			},
		);

		// -- People ------------------------------------------------------------------------------------------

		ctx.hooks.after(
			"builtin:people/person.merged",
			async ({ fromPersonId, intoPersonId }) => {
				await ctx.db
					.update(signature)
					.set({ currentId: intoPersonId })
					.where(eq(signature.currentId, fromPersonId));
			},
		);
		// A signature that is in force needs its name.
		ctx.hooks.collect(
			"builtin:people/person.before-forget",
			async ({ personId }) => {
				const [found] = await ctx.db
					.select({ id: signature.id })
					.from(signature)
					.innerJoin(request, eq(request.id, signature.requestId))
					.where(
						and(eq(signature.currentId, personId), isNull(request.voidedAt)),
					)
					.limit(1);
				return found && { reason: m.forget_signed };
			},
		);
		ctx.hooks.after("builtin:people/person.forgotten", async ({ personId }) => {
			const named = await ctx.db
				.update(signature)
				.set({ name: null })
				.where(eq(signature.currentId, personId))
				.returning({ requestId: signature.requestId });
			// The next download makes them anew, without the name.
			for (const { requestId } of named) {
				await removeCopies(ctx.storage, requestId);
			}
		});

		// -- Reading -----------------------------------------------------------------------------------------

		/** Whether whoever is signed in could be asked to sign: they are in the people group of a role. */
		ctx.availability.define("signer", async ({ kind: who, id }) => {
			if (who !== "user") return false;
			const groupIds = await ctx.cache.cached(
				"groups",
				async () => {
					const all = await ctx.db.select().from(typeSettings);
					return [
						...new Set(
							all.flatMap(({ roles }) => roles.map(({ groupId }) => groupId)),
						),
					];
				},
				{ invalidatedBy: SETTINGS_TOPIC },
			);
			if (groupIds.length === 0) return false;
			return ctx.asSystem(async () => {
				const person = await people().personOfUser(id!);
				if (person === undefined) return false;
				const isIn = signing.membership(person.personId);
				for (const groupId of groupIds) {
					if (await isIn(groupId)) return true;
				}
				return false;
			});
		});

		ctx.hooks.collect("protocol.badges", async ({ protocolId, actor }) => {
			const row = await reading.find(ctx.db, protocolId);
			if (row !== undefined) {
				return signatureBadges(await reading.viewOf(ctx.db, row));
			}
			const mayRead =
				actor.kind === "user" &&
				(await ctx.asUser(actor.id!, () => signing.mayReadAll(protocolId)));
			const voided = mayRead
				? await reading.voidedOf(ctx.db, protocolId)
				: undefined;
			return voided && [voidBadge(voided.at)];
		});

		ctx.actions.define("panel", {
			...declared.panel,
			permission: PERMISSION_READ,
			handler: async ({ protocolId }, { db }) => {
				const summary = await ctx.protocols.get(protocolId);
				if (summary?.status !== "published") return { mayRequest: false };
				const row = await reading.find(db, protocolId);
				const voided = (await signing.mayReadAll(protocolId))
					? await reading.voidedOf(db, protocolId)
					: undefined;
				const settings = await requests.settingsOf(db, summary.typeId);
				const isEditor = await ctx.permissions.allows({
					permission: PERMISSION_EDIT,
					resource: { protocolId },
				});
				return {
					slug: summary.slug,
					...(row === undefined ? {} : { view: await reading.viewOf(db, row) }),
					...(voided === undefined ? {} : { voided }),
					mayRequest:
						row === undefined && isEditor && (settings?.since ?? null) !== null,
				};
			},
		});

		/** What the page about the signatures shows of a protocol that has some. */
		const detailsOf = async (db: PluginDb, { id, slug }: ProtocolSummary) => {
			const row = await reading.find(db, id);
			if (row === undefined) return undefined;
			const { typeName, date } = row;
			return { slug, typeName, date, view: await reading.viewOf(db, row) };
		};

		ctx.actions.define("details", {
			...declared.details,
			permission: PERMISSION_READ,
			handler: async ({ slug }, { db }) => {
				const summary =
					slug === undefined ? undefined : await ctx.protocols.getBySlug(slug);
				const protocol =
					summary === undefined ? undefined : await detailsOf(db, summary);
				return protocol === undefined ? {} : { protocol };
			},
		});

		ctx.actions.define("waiting", {
			...declared.waiting,
			permission: PERMISSION_SIGN,
			handler: (_input, { db }) => reading.waitingFor(db),
		});

		// -- Signing -----------------------------------------------------------------------------------------

		ctx.actions.define("sign", {
			...declared.sign,
			permission: PERMISSION_SIGN,
			handler: async (input, { db }) => {
				const problem = await signing.sign(db, input);
				return problem === undefined ? {} : { problem };
			},
		});

		ctx.actions.define("ask", {
			...declared.ask,
			permission: PERMISSION_EDIT,
			protocol: "protocolId",
			handler: async ({ protocolId }, { db }) => {
				const row = await requests.settle(db, protocolId, { begin: "always" });
				if (row === undefined) return { done: false };
				await ctx.audit.write(db, {
					action: "signatures.requested",
					subject: protocolId,
				});
				return { done: true };
			},
		});

		// -- The signed copy ---------------------------------------------------------------------------------

		/** The request of a protocol whose version whoever asks may read. */
		const readable = async (
			db: PluginDb,
			protocolId: string,
			version: (typeof VERSIONS)[number],
		): Promise<Request | undefined> => {
			const row = await reading.find(db, protocolId);
			return row !== undefined &&
				(version === "public" || (await signing.mayReadAll(protocolId)))
				? row
				: undefined;
		};

		ctx.routes.add({
			method: "GET",
			path: "/protocols/:slug/signed.pdf",
			auth: "public",
			input: v.object({ version: v.optional(v.picklist(VERSIONS), "public") }),
			handler: async ({ version }, { db, params, locale }) => {
				const missing = () => sentence(404, m.copy_missing({}, { locale }));
				const summary = await ctx.protocols.getBySlug(params["slug"]!);
				const row = summary && (await readable(db, summary.id, version));
				if (row === undefined) return missing();
				let copy: Uint8Array | undefined;
				try {
					copy = await copies.copyOf(db, row, version);
				} catch (error) {
					if (!(error instanceof SignedFileError)) throw error;
					ctx.logger.error(
						{ err: error, protocolId: row.protocolId },
						"The stored PDF of a signed protocol is missing or was changed",
					);
					return sentence(409, m.copy_changed({}, { locale }));
				}
				if (copy === undefined) return missing();
				return new Response(copy as BodyInit, {
					headers: {
						"content-type": "application/pdf",
						"content-length": String(copy.byteLength),
						// A slug has only letters, digits and hyphens.
						"content-disposition": `attachment; filename="${summary!.slug}-signed.pdf"`,
						"x-content-type-options": "nosniff",
						"cache-control": "private, no-cache",
					},
				});
			},
		});

		// -- The settings of a meeting type ------------------------------------------------------------------

		const groups = async () =>
			(await ctx.asSystem(() => people().listGroups())).map(
				({ groupId, displayName }) => ({ id: groupId, name: displayName }),
			);

		ctx.actions.define("typeSettings", {
			...declared.typeSettings,
			permission: PERMISSION_TYPE,
			meetingType: "typeId",
			handler: async ({ typeId }, { db }) => {
				const {
					roles = [],
					level = LEVELS[0],
					needsApproval = true,
					remindDays = REMIND_DAYS,
				} = (await requests.settingsOf(db, typeId)) ?? {};
				return {
					roles,
					level,
					needsApproval,
					remindDays,
					groups: await groups(),
					approvals: ctx.plugins.get("builtin:meetings") !== undefined,
				};
			},
		});

		ctx.actions.define("saveTypeSettings", {
			...declared.saveTypeSettings,
			permission: PERMISSION_TYPE,
			meetingType: "typeId",
			handler: async ({ typeId, ...entered }, { db }) => {
				const { roles } = entered;
				const distinct = (values: string[]) =>
					new Set(values).size === values.length;
				if (
					roles.some(({ name }) => name === "") ||
					!distinct(roles.map(({ name }) => name)) ||
					!distinct(roles.map(({ id }) => id))
				) {
					return { problem: "names" as const };
				}
				const known = await groups();
				if (
					roles.some(({ groupId }) => !known.some(({ id }) => id === groupId))
				) {
					return { problem: "group" as const };
				}
				const before = await requests.settingsOf(db, typeId);
				const values = {
					...entered,
					since:
						roles.length === 0 ? null : (before?.since ?? instantText(now())),
				};
				await db
					.insert(typeSettings)
					.values({ typeId, ...values })
					.onConflictDoUpdate({ target: typeSettings.typeId, set: values });
				await ctx.cache.invalidate(db, SETTINGS_TOPIC);
				await changed.emit(db, { typeId });
				await ctx.audit.write(db, {
					action: "settings.changed",
					subject: typeId,
					data: entered,
				});
				return {};
			},
		});

		return {
			async statusOf(protocolId) {
				const row = await reading.find(ctx.db, protocolId);
				if (row === undefined) return undefined;
				const signed = await requests.signaturesOf(ctx.db, row.id);
				return {
					state: await reading.stateOf(row),
					missing: signing.openRoles(row, signed).map(({ name }) => name),
				};
			},
			async signedPdf({ protocolId, version = "public" }) {
				const row = await readable(ctx.db, protocolId, version);
				const bytes =
					row &&
					(await ctx.db.transaction((tx) => copies.copyOf(tx, row, version)));
				if (bytes === undefined) return undefined;
				const { slug } = (await ctx.protocols.get(protocolId))!;
				return { bytes, filename: `${slug}-signed.pdf` };
			},
		};
	},
});
