import { defineServer, type PluginDb } from "@tingbok/plugin-sdk";
import type {} from "@tingbok/plugin-sdk/builtin/calendar";
import type {} from "@tingbok/plugin-sdk/builtin/mail";
import type {} from "@tingbok/plugin-sdk/builtin/meetings";
import type {} from "@tingbok/plugin-sdk/builtin/motions";
import type {} from "@tingbok/plugin-sdk/builtin/people";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { and, asc, count, eq } from "drizzle-orm";
import * as v from "valibot";
import { declared } from "./actions.ts";
import { fileKey, registerDatasets, removeResolutions } from "./datasets.ts";
import { m } from "./i18n.gen.js";
import { createMails } from "./mails.ts";
import manifest from "./manifest.ts";
import { createMinutes } from "./minutes.ts";
import { resolutionPage } from "./paths.ts";
import { createReading, PERMISSION_EDIT, PERMISSION_TYPE } from "./reading.ts";
import { recordBlock } from "./record.ts";
import {
	file,
	kind,
	participant,
	type Participant,
	resolution,
	type Resolution,
} from "./schema.ts";
import { recordHead } from "./sheet.ts";
import { type KindTerms, settled, type Terms } from "./terms.ts";
import { instantOf, remindAt, suggestedDeadline, wallTime } from "./times.ts";
import {
	BLOCK_LANG,
	ENDED,
	FILE_BYTES_MAX,
	FILE_NAME_MAX,
	FILES_MAX,
	KINDS_MAX,
	NUMBER,
	numberOf,
} from "./types.ts";
import {
	createVoting,
	isStarted,
	participantOfToken,
	type Started,
} from "./voting.ts";

const PERMISSION_READ = "tingbok:circulation.read";
const PERMISSION_VOTE = "tingbok:circulation.vote";
/** How many published protocols the form offers for approval. */
const APPROVABLE_MAX = 50;

/** The header that names a download: an ASCII name for old clients, and the full one (RFC 6266). */
function attachment(filename: string): string {
	const ascii = filename.replace(/[^\x20-\x7e]|["\\%]/g, "_");
	const full = encodeURIComponent(filename).replace(
		/['()*]/g,
		(char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
	);
	return `attachment; filename="${ascii}"; filename*=UTF-8''${full}`;
}

/** The name of an uploaded file as it is shown and downloaded: no folders and no control characters. */
export const fileName = (name: string): string =>
	name
		.split(/[\\/]/)
		.at(-1)!
		.replace(/\p{Cc}/gu, "")
		.trim()
		.slice(0, FILE_NAME_MAX);

export default defineServer({
	manifest,
	actions: declared,
	pages: {
		"/": { load: "list", initial: "list" },
		"/resolution": { load: "resolution" },
		"/vote": { load: "linked" },
	},
	setup: (ctx) => {
		const now = () => Temporal.Now.instant();
		// Required dependencies: they run whenever this plugin does.
		const people = () => ctx.plugins.get("builtin:people")!;
		const motions = () => ctx.plugins.get("builtin:motions")!;
		const engine = () => ctx.plugins.get("tingbok:ballots")!;
		const calendar = () => ctx.plugins.get("builtin:calendar");

		const eventEntries = {
			resolutionId: v.string(),
			number: v.string(),
			typeId: v.string(),
		};
		const started = ctx.events.define(
			"resolution.started",
			v.object(eventEntries),
		);
		const closed = ctx.events.define(
			"resolution.closed",
			v.object({ ...eventEntries, state: v.picklist(ENDED) }),
		);

		const deadlineOf = ({ deadline, timeZone }: Started) =>
			instantOf(deadline, timeZone);
		const voting = createVoting(ctx, { now, started, closed, deadlineOf });
		const minutes = createMinutes(ctx, now);
		const mails = createMails(ctx);
		const reading = createReading(ctx);
		registerDatasets(ctx.datasets, ctx.storage);

		// -- What happens by itself --------------------------------------------------------------------------

		const load = async (id: string): Promise<Started | undefined> => {
			const [row] = await ctx.db
				.select()
				.from(resolution)
				.where(eq(resolution.id, id));
			return row !== undefined && isStarted(row) ? row : undefined;
		};

		// The calendar is optional: every instance registers the deadlines there whenever it starts.
		ctx.plugins.extend("builtin:calendar", (found) =>
			found.registerSourceKind({
				id: "deadline",
				label: m.calendar_kind,
				defaultEnabled: true,
			}),
		);
		const eventKey = (id: string) => `tingbok:circulation/deadline:${id}`;
		const putInCalendars = async (row: Started) => {
			const users: string[] = [];
			const voters = await ctx.db
				.select()
				.from(participant)
				.where(eq(participant.resolutionId, row.id));
			for (const { currentId } of voters) {
				const userId = await people().userIdOf(currentId);
				if (userId !== undefined) users.push(userId);
			}
			if (users.length === 0) return;
			const number = numberOf(row.number);
			await calendar()?.upsertEvent(
				{
					sourceKey: eventKey(row.id),
					title: `${number} ${row.title}`,
					start: Temporal.PlainDateTime.from(row.deadline),
					url: new URL(resolutionPage(number), ctx.config.baseUrl).href,
					status: "confirmed",
					audience: { users },
				},
				{ typeId: row.typeId },
			);
		};

		ctx.jobs.define<{ id: string }>("remind", async ({ id }) => {
			const row = await load(id);
			if (row?.state === "open" && row.ballotId !== null) {
				await mails.send("reminder", row);
			}
		});

		ctx.hooks.after(
			"tingbok:circulation/resolution.started",
			async ({ resolutionId: id }) => {
				await ctx.db.transaction((tx) => voting.launch(tx, id));
				const row = await load(id);
				if (row?.state !== "open") return;
				const { remindDays } = row.terms;
				const at = remindAt(row.deadline, remindDays, row.timeZone);
				if (remindDays > 0 && Temporal.Instant.compare(at, now()) > 0) {
					await ctx.jobs.enqueue("remind", { id }, { key: id, startAfter: at });
				}
				await putInCalendars(row);
				await mails.send("invited", row);
			},
		);

		ctx.hooks.after(
			"tingbok:ballots/ballot.closed",
			async ({ plugin, ref }) => {
				if (plugin !== ctx.id) return;
				await ctx.db.transaction((tx) => voting.finish(tx, ref!));
			},
		);

		ctx.hooks.after(
			"tingbok:circulation/resolution.closed",
			async ({ resolutionId: id, state }) => {
				await ctx.jobs.cancel("remind", { key: id });
				await calendar()?.removeEvent(eventKey(id));
				await minutes.conclude(id);
				await minutes.record(id);
				const row = await load(id);
				if (row === undefined) return;
				await mails.send(state === "withdrawn" ? "withdrawn" : "over", row);
			},
		);

		// A protocol that is planned takes in what waited for one.
		ctx.hooks.after("protocol.create", ({ typeId }) =>
			minutes.recordWaiting(typeId),
		);
		ctx.hooks.after("protocol.compiled", minutes.compiled);
		ctx.hooks.after("protocol.delete", ({ protocolId }) =>
			minutes.deleted(protocolId),
		);

		ctx.hooks.after(
			"builtin:people/person.merged",
			async ({ fromPersonId, intoPersonId }) => {
				await ctx.db
					.update(participant)
					.set({ currentId: intoPersonId })
					.where(eq(participant.currentId, fromPersonId));
			},
		);
		ctx.hooks.after("builtin:people/person.forgotten", async ({ personId }) => {
			await ctx.db
				.update(participant)
				.set({ comment: null, token: null, tokenHash: null })
				.where(eq(participant.currentId, personId));
		});

		// The head of a record in a PDF; the text below it is the app's own rendering.
		ctx.hooks.wrap("export.pdf.block", async (next, payload) => {
			if (payload.block !== BLOCK_LANG) return next();
			const inner = (await next()) as unknown as string;
			const parsed = v.safeParse(recordBlock, payload.attributes);
			return parsed.success ? `${recordHead(parsed.output)}${inner}` : inner;
		});

		// -- Reading -----------------------------------------------------------------------------------------

		const KINDS_TOPIC = "kinds";
		ctx.availability.define("used", ({ kind: who }) =>
			who !== "user"
				? false
				: ctx.cache.cached(
						"used",
						async () => {
							const [found] = await ctx.db
								.select({ id: kind.id })
								.from(kind)
								.limit(1);
							return found !== undefined;
						},
						{ invalidatedBy: KINDS_TOPIC },
					),
		);

		ctx.actions.define("list", {
			...declared.list,
			permission: PERMISSION_READ,
			handler: async (_input, { db }) => {
				const { rows, more, editable } = await reading.listed(db);
				const used = new Set(
					(await db.select({ typeId: kind.typeId }).from(kind)).map(
						({ typeId }) => typeId,
					),
				);
				const isWaiting = async (row: Resolution, voter?: Participant) => {
					const { state, ballotId } = row;
					if (state !== "open" || ballotId === null || !voter) return false;
					const own = await ctx.asSystem(() =>
						engine().forVoter({ ballotId, personId: voter.personId }),
					);
					return own?.status === "open";
				};
				const resolutions = [];
				for (const { row, voter } of rows) {
					resolutions.push({
						id: numberOf(row.number),
						title: row.title,
						typeName: await reading.typeNameOf(row.typeId),
						state: row.state,
						deadline: row.deadline,
						waiting: await isWaiting(row, voter),
					});
				}
				return {
					resolutions,
					more,
					types: editable.filter(({ id }) => used.has(id)),
				};
			},
		});

		/** Opens or ends a vote that is due, when somebody looks before the event of it arrived. */
		const caughtUp = async (
			db: PluginDb,
			row: Resolution,
		): Promise<Resolution> => {
			if (row.state !== "open") return row;
			await ctx.asSystem(async () => {
				await voting.launch(db, row.id);
				await voting.finish(db, row.id);
			});
			return (await reading.byNumber(db, numberOf(row.number)))!;
		};

		ctx.actions.define("resolution", {
			...declared.resolution,
			permission: PERMISSION_READ,
			handler: async ({ id }, { db }) => {
				if (id === undefined || !NUMBER.test(id)) return {};
				const row = await reading.byNumber(db, id);
				const reader = row && (await reading.readerOf(db, row));
				if (reader === undefined) return {};
				return {
					resolution: await reading.viewOf(
						db,
						await caughtUp(db, row!),
						reader,
					),
				};
			},
		});

		ctx.actions.define("linked", {
			...declared.linked,
			permission: PERMISSION_VOTE,
			handler: async ({ token }, { db }) => {
				const own = token && (await participantOfToken(db, token));
				return own
					? {
							resolution: await reading.viewOf(
								db,
								await caughtUp(db, own.found),
								{
									internal: false,
									editor: false,
									manager: false,
									voter: own.row,
								},
							),
						}
					: {};
			},
		});

		// -- Voting ------------------------------------------------------------------------------------------

		/**
		 * Who votes, and on what. The resolution stays locked against its end until the transaction ends, so that
		 * what is noted here about the vote is in its record.
		 */
		const voterOf = async (
			db: PluginDb,
			input: { id?: string | undefined; token?: string | undefined },
		): Promise<{ voter: Participant; row: Started } | undefined> => {
			let voter: Participant | undefined;
			let id: string | undefined;
			if (input.token !== undefined) {
				const own = await participantOfToken(db, input.token);
				voter = own?.row;
				id = own?.found.id;
			} else if (input.id !== undefined) {
				id = (await reading.byNumber(db, input.id))?.id;
				voter = id === undefined ? undefined : await reading.takesPart(db, id);
			}
			if (voter === undefined) return undefined;
			const [row] = await db
				.select()
				.from(resolution)
				.where(eq(resolution.id, id!))
				.for("share");
			return { voter, row: row as Started };
		};
		const noteLink = async (
			db: PluginDb,
			voter: Participant,
			token: string | undefined,
		) => {
			if (token === undefined || voter.viaLink) return;
			await db
				.update(participant)
				.set({ viaLink: true })
				.where(eq(participant.id, voter.id));
		};

		ctx.actions.define("vote", {
			...declared.vote,
			permission: PERMISSION_VOTE,
			handler: async ({ option, ...who }, { db }) => {
				const own = await voterOf(db, who);
				if (own === undefined) return { outcome: "not-a-voter" as const };
				const { voter, row } = own;
				if (row.state !== "open" || row.ballotId === null) {
					return { outcome: "closed" as const };
				}
				const outcome = await ctx.asSystem(() =>
					engine().vote({
						ballotId: row.ballotId!,
						personId: voter.personId,
						option,
					}),
				);
				if (outcome === "counted") {
					await noteLink(db, voter, who.token);
					await ctx.asSystem(() => voting.closeWhenComplete(row));
				}
				return { outcome };
			},
		});

		ctx.actions.define("papers", {
			...declared.papers,
			permission: PERMISSION_VOTE,
			handler: async ({ blinded, ...who }, { db }) => {
				const own = await voterOf(db, who);
				if (own === undefined) return { outcome: "not-a-voter" };
				if (own.row.state !== "open" || own.row.ballotId === null) {
					return { outcome: "closed" };
				}
				return ctx.asSystem(() =>
					engine().issue({
						ballotId: own.row.ballotId!,
						personId: own.voter.personId,
						blinded,
					}),
				);
			},
		});

		ctx.actions.define("settle", {
			...declared.settle,
			permission: PERMISSION_VOTE,
			handler: async (who, { db }) => {
				const own = await voterOf(db, who);
				if (own?.row.state !== "open" || own.row.ballotId === null) return {};
				await noteLink(db, own.voter, who.token);
				await ctx.asSystem(() => voting.closeWhenComplete(own.row));
				return {};
			},
		});

		ctx.actions.define("comment", {
			...declared.comment,
			permission: PERMISSION_VOTE,
			handler: async ({ text, ...who }, { db }) => {
				const own = await voterOf(db, who);
				if (own?.row.state !== "open") return { done: false };
				await db
					.update(participant)
					.set({ comment: text === "" ? null : text })
					.where(eq(participant.id, own.voter.id));
				return { done: true };
			},
		});

		// -- Running a resolution ----------------------------------------------------------------------------

		/** A resolution of the meeting type the caller edits, locked until the transaction ends. */
		const inType = async (
			db: PluginDb,
			{ typeId, id }: { typeId: string; id: string },
		): Promise<Resolution | undefined> => {
			const [row] = await db
				.select()
				.from(resolution)
				.where(
					and(
						eq(resolution.typeId, typeId),
						eq(resolution.number, Number(id.slice(2))),
					),
				)
				.for("update");
			return row;
		};
		const draftOf = async (
			db: PluginDb,
			input: { typeId: string; id: string },
		) => {
			const row = await inType(db, input);
			return row?.state === "draft" ? row : undefined;
		};
		const kindOf = async (
			db: PluginDb,
			typeId: string,
			id: string | null,
		): Promise<KindTerms | undefined> => {
			if (id === null) return undefined;
			const [row] = await db
				.select()
				.from(kind)
				.where(and(eq(kind.id, id), eq(kind.typeId, typeId)));
			return row?.terms;
		};
		const kindsOf = (db: PluginDb, typeId: string) =>
			db
				.select()
				.from(kind)
				.where(eq(kind.typeId, typeId))
				.orderBy(asc(kind.id));

		/** The published protocols of a meeting type whose minutes nobody approved yet. */
		const approvable = async (typeId: string) => {
			const meetings = ctx.plugins.get("builtin:meetings");
			if (meetings === undefined) return [];
			const { protocols } = await ctx.protocols.find({
				typeId,
				status: "published",
				order: "published",
				limit: APPROVABLE_MAX,
			});
			const open: { id: string; name: string }[] = [];
			for (const { id } of protocols) {
				if ((await meetings.approvalOf(id))?.state !== "unapproved") continue;
				open.push({ id, name: (await reading.protocolName(id))!.name });
			}
			return open;
		};

		/** Who votes on a kind of resolution, and who of them can neither sign in nor gets a link they could use. */
		const electorateOf = (terms: KindTerms) =>
			ctx.asSystem(async () => {
				const members = await people().memberWeights(terms.groupId);
				const { omitted } = await people().recipientsOf(members);
				const unwritten = new Set(omitted.map(({ personId }) => personId));
				const voters = [];
				for (const { personId, weight } of members) {
					const hasAccount = (await people().userIdOf(personId)) !== undefined;
					voters.push({
						personId,
						weight,
						link: terms.links && !hasAccount,
						unreachable:
							unwritten.has(personId) || (!hasAccount && !terms.links),
					});
				}
				return voters;
			});

		ctx.actions.define("draft", {
			...declared.draft,
			permission: PERMISSION_EDIT,
			meetingType: "typeId",
			handler: async ({ typeId, id }, { db }) => {
				const timeZone = await ctx.time.getTimezone({ typeId });
				const row =
					id === undefined ? undefined : await draftOf(db, { typeId, id });
				return {
					typeName: await reading.typeNameOf(typeId),
					kinds: (await kindsOf(db, typeId))
						.map(({ id: kindId, terms }) => ({
							id: kindId,
							name: terms.name,
							deadline: suggestedDeadline(now(), terms.days, timeZone),
						}))
						.sort((a, b) => a.name.localeCompare(b.name)),
					timeZone,
					approvable: await approvable(typeId),
					...(row === undefined
						? {}
						: {
								stored: {
									kindId: row.kindId,
									title: row.title,
									body: row.body,
									deadline: row.deadline,
									approves: row.approves,
								},
							}),
				};
			},
		});

		ctx.actions.define("saveDraft", {
			...declared.saveDraft,
			permission: PERMISSION_EDIT,
			meetingType: "typeId",
			handler: async ({ typeId, id, approves = null, ...values }, { db }) => {
				const row =
					id === undefined ? undefined : await draftOf(db, { typeId, id });
				if (id !== undefined && row === undefined) {
					return { problem: "gone" as const };
				}
				if (values.title === "") return { problem: "title" as const };
				if ((await kindOf(db, typeId, values.kindId)) === undefined) {
					return { problem: "kind" as const };
				}
				if (wallTime(values.deadline) === undefined) {
					return { problem: "deadline" as const };
				}
				if (
					approves !== null &&
					!(await approvable(typeId)).some((found) => found.id === approves)
				) {
					return { problem: "approves" as const };
				}
				const set = { ...values, approves };
				if (row !== undefined) {
					await db.update(resolution).set(set).where(eq(resolution.id, row.id));
					return { id: numberOf(row.number) };
				}
				const [created] = await db
					.insert(resolution)
					.values({
						id: crypto.randomUUID(),
						typeId,
						state: "draft",
						createdAt: now().toString({ smallestUnit: "millisecond" }),
						...set,
					})
					.returning({ number: resolution.number });
				return { id: numberOf(created!.number) };
			},
		});

		ctx.actions.define("electorate", {
			...declared.electorate,
			permission: PERMISSION_EDIT,
			meetingType: "typeId",
			handler: async (input, { db }) => {
				const row = await draftOf(db, input);
				const terms = await kindOf(db, input.typeId, row?.kindId ?? null);
				if (terms === undefined) return { voters: 0, unreachable: [] };
				const voters = await electorateOf(terms);
				return {
					voters: voters.length,
					unreachable: await reading.namesOf(
						voters
							.filter(({ unreachable }) => unreachable)
							.map(({ personId }) => personId),
					),
				};
			},
		});

		/** The terms a vote starts with: the kind and the rule of its category as they are now. */
		const termsNow = async (
			kindTerms: KindTerms,
		): Promise<Terms | { problem: "category" | "weighted-secret" }> => {
			const terms = settled(kindTerms);
			const category = (await motions().categories()).find(
				({ key }) => key === terms.category,
			);
			if (category === undefined) return { problem: "category" };
			if (category.weighted && terms.mode === "secret") {
				return { problem: "weighted-secret" };
			}
			const { label, rule, weighted } = category;
			return { ...terms, categoryLabel: label, rule, weighted };
		};

		ctx.actions.define("start", {
			...declared.start,
			permission: PERMISSION_EDIT,
			meetingType: "typeId",
			handler: async (input, { db, actor }) => {
				const row = await draftOf(db, input);
				if (row === undefined) return { problem: "gone" as const };
				const stored = await kindOf(db, input.typeId, row.kindId);
				if (stored === undefined) return { problem: "kind" as const };
				const terms = await termsNow(stored);
				if ("problem" in terms) return terms;
				const timeZone = await ctx.time.getTimezone({ typeId: input.typeId });
				const closesAt = instantOf(row.deadline, timeZone);
				if (Temporal.Instant.compare(closesAt, now()) <= 0) {
					return { problem: "deadline" as const };
				}
				const voters = await electorateOf(terms);
				if (voters.length === 0) return { problem: "no-voters" as const };
				await voting.begin(db, row, {
					terms,
					timeZone,
					startedBy: actor.id!,
					voters,
				});
				await ctx.audit.write(db, {
					action: "resolution.started",
					subject: input.id,
					data: { typeId: row.typeId, voters: voters.length },
				});
				return {};
			},
		});

		ctx.actions.define("removeDraft", {
			...declared.removeDraft,
			permission: PERMISSION_EDIT,
			meetingType: "typeId",
			handler: async (input, { db }) => {
				const row = await draftOf(db, input);
				if (row === undefined) return { done: false };
				await removeResolutions(db, ctx.storage, [row.id]);
				return { done: true };
			},
		});

		ctx.actions.define("removeFile", {
			...declared.removeFile,
			permission: PERMISSION_EDIT,
			meetingType: "typeId",
			handler: async ({ file: fileId, ...input }, { db }) => {
				const row = await draftOf(db, input);
				if (row === undefined) return { done: false };
				const [removed] = await db
					.delete(file)
					.where(and(eq(file.id, fileId), eq(file.resolutionId, row.id)))
					.returning({ id: file.id });
				if (removed !== undefined) await ctx.storage.delete(fileKey(fileId));
				return { done: removed !== undefined };
			},
		});

		/** Whether whoever asks may end this vote: whoever started it, and those who manage the meeting type. */
		const mayEnd = async (row: Resolution, userId: string | undefined) =>
			row.startedBy === userId ||
			(await reading.allows(PERMISSION_TYPE, row.typeId));

		ctx.actions.define("close", {
			...declared.close,
			permission: PERMISSION_EDIT,
			meetingType: "typeId",
			handler: async (input, { db, actor }) => {
				const row = await inType(db, input);
				if (row?.state !== "open" || !(await mayEnd(row, actor.id))) {
					return { done: false };
				}
				await ctx.asSystem(async () => {
					const ballotId = await voting.launch(db, row.id);
					await engine().close(ballotId!);
					await voting.finish(db, row.id);
				});
				await ctx.audit.write(db, {
					action: "resolution.closed",
					subject: input.id,
				});
				return { done: true };
			},
		});

		ctx.actions.define("withdraw", {
			...declared.withdraw,
			permission: PERMISSION_EDIT,
			meetingType: "typeId",
			handler: async (input, { db, actor }) => {
				const row = await inType(db, input);
				if (row === undefined || !(await mayEnd(row, actor.id))) {
					return { done: false };
				}
				const withdrawn = await ctx.asSystem(() => voting.withdraw(db, row.id));
				if (withdrawn) {
					await ctx.audit.write(db, {
						action: "resolution.withdrawn",
						subject: input.id,
					});
				}
				return { done: withdrawn };
			},
		});

		// -- Files -------------------------------------------------------------------------------------------

		ctx.routes.add({
			method: "POST",
			path: "/types/:type/resolutions/:id/files",
			permission: PERMISSION_EDIT,
			resource: ({ type }) => ({ typeId: type! }),
			body: "form",
			// The form around the file takes a little more.
			maxBytes: FILE_BYTES_MAX + 16 * 1024,
			output: v.object({
				id: v.optional(v.string()),
				problem: v.optional(v.picklist(["gone", "too-many", "name", "size"])),
			}),
			handler: async (form, { db, params }) => {
				const id = params["id"]!;
				const row = NUMBER.test(id)
					? await draftOf(db, { typeId: params["type"]!, id })
					: undefined;
				if (row === undefined) return { problem: "gone" as const };
				const uploaded = form.get("file");
				if (!(uploaded instanceof File)) return { problem: "name" as const };
				const name = fileName(uploaded.name);
				if (name === "") return { problem: "name" as const };
				if (uploaded.size === 0 || uploaded.size > FILE_BYTES_MAX) {
					return { problem: "size" as const };
				}
				const [stored] = await db
					.select({ files: count() })
					.from(file)
					.where(eq(file.resolutionId, row.id));
				if (stored!.files >= FILES_MAX) return { problem: "too-many" as const };
				const fileId = crypto.randomUUID();
				await db.insert(file).values({
					id: fileId,
					resolutionId: row.id,
					name,
					size: uploaded.size,
				});
				// Last: when it fails, the row goes with the transaction.
				await ctx.storage.put(
					fileKey(fileId),
					new Uint8Array(await uploaded.arrayBuffer()),
				);
				return { id: fileId };
			},
		});

		ctx.routes.add({
			method: "GET",
			path: "/files/:id",
			permission: PERMISSION_VOTE,
			handler: async (_input, { db, params, query }) => {
				const missing = () => new Response(null, { status: 404 });
				const [found] = await db
					.select({ stored: file, row: resolution })
					.from(file)
					.innerJoin(resolution, eq(resolution.id, file.resolutionId))
					.where(eq(file.id, params["id"]!));
				if (found === undefined) return missing();
				const token = query.get("token");
				const mayRead =
					token === null
						? (await reading.readerOf(db, found.row)) !== undefined
						: (await participantOfToken(db, token))?.found.id === found.row.id;
				const content = mayRead
					? await ctx.storage.read(fileKey(found.stored.id))
					: undefined;
				if (content === undefined) return missing();
				return new Response(content.body, {
					headers: {
						// Always a download: a file from somebody else must not run as a page of the app.
						"content-type": "application/octet-stream",
						"content-disposition": attachment(found.stored.name),
						"content-length": String(content.size),
						"cache-control": "private, no-store",
						"x-content-type-options": "nosniff",
					},
				});
			},
		});

		// -- The kinds of a meeting type ---------------------------------------------------------------------

		const managedTypes = async () => {
			const managed: { id: string; name: string }[] = [];
			for (const { id, name } of await ctx.types.readable()) {
				if (await reading.allows(PERMISSION_TYPE, id)) {
					managed.push({ id, name });
				}
			}
			return managed;
		};
		const groups = async () =>
			(await ctx.asSystem(() => people().listGroups())).map(
				({ groupId, displayName }) => ({ id: groupId, name: displayName }),
			);

		ctx.actions.define("kinds", {
			...declared.kinds,
			permission: PERMISSION_TYPE,
			meetingType: "typeId",
			handler: async ({ typeId }, { db }) => ({
				kinds: (await kindsOf(db, typeId))
					.map(({ id, terms }) => ({ id, ...terms }))
					.sort((a, b) => a.name.localeCompare(b.name)),
				groups: await groups(),
				categories: (await motions().categories()).map(
					({ key, label, weighted }) => ({ id: key, name: label, weighted }),
				),
				types: await managedTypes(),
			}),
		});

		ctx.actions.define("saveKind", {
			...declared.saveKind,
			permission: PERMISSION_TYPE,
			meetingType: "typeId",
			handler: async ({ typeId, id, ...entered }, { db }) => {
				const all = await kindsOf(db, typeId);
				if (id !== undefined && !all.some((found) => found.id === id)) {
					return { problem: "gone" as const };
				}
				if (id === undefined && all.length >= KINDS_MAX) {
					return { problem: "too-many" as const };
				}
				if (!(await groups()).some((group) => group.id === entered.groupId)) {
					return { problem: "group" as const };
				}
				const terms = await termsNow(entered);
				if ("problem" in terms) return terms;
				if (
					!(await managedTypes()).some(
						(type) => type.id === entered.recordTypeId,
					)
				) {
					return { problem: "record-type" as const };
				}
				const values = { typeId, terms: settled(entered) };
				const kindId = id ?? crypto.randomUUID();
				await db
					.insert(kind)
					.values({ id: kindId, ...values })
					.onConflictDoUpdate({ target: kind.id, set: values });
				await ctx.cache.invalidate(db, KINDS_TOPIC);
				await ctx.audit.write(db, {
					action: id === undefined ? "kind.created" : "kind.changed",
					subject: kindId,
					data: { typeId, ...values.terms },
				});
				return {};
			},
		});

		ctx.actions.define("removeKind", {
			...declared.removeKind,
			permission: PERMISSION_TYPE,
			meetingType: "typeId",
			handler: async ({ typeId, id }, { db }) => {
				const [removed] = await db
					.delete(kind)
					.where(and(eq(kind.id, id), eq(kind.typeId, typeId)))
					.returning({ terms: kind.terms });
				if (removed === undefined) return { done: false };
				await ctx.cache.invalidate(db, KINDS_TOPIC);
				await ctx.audit.write(db, {
					action: "kind.removed",
					subject: id,
					data: { typeId, name: removed.terms.name },
				});
				return { done: true };
			},
		});
	},
});
