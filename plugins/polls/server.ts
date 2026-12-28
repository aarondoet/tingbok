import { defineServer, type PluginDb } from "@tingbok/plugin-sdk";
import type {} from "@tingbok/plugin-sdk/builtin/calendar";
import type {} from "@tingbok/plugin-sdk/builtin/mail";
import type {} from "@tingbok/plugin-sdk/builtin/meetings";
import type {} from "@tingbok/plugin-sdk/builtin/people";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { and, count, eq } from "drizzle-orm";
import * as v from "valibot";
import { declared } from "./actions.ts";
import { askedOf } from "./asking.ts";
import { registerDatasets } from "./datasets.ts";
import { createMails } from "./mails.ts";
import manifest from "./manifest.ts";
import { createPolling, isOver, lock, ofToken, pollById } from "./polling.ts";
import { createReading } from "./reading.ts";
import { answersOf, optionsOf } from "./rules.ts";
import {
	type Outcome,
	participant,
	type Participant,
	poll,
	type Poll,
} from "./schema.ts";
import { instantOf, inZone, remindAt, wallTime } from "./times.ts";
import { newToken } from "./tokens.ts";
import { PEOPLE_MAX, type PollOption } from "./types.ts";

const PERMISSION_READ = "tingbok:polls.read";
const PERMISSION_CREATE = "tingbok:polls.create";
const PERMISSION_ANSWER = "tingbok:polls.answer";
const PERMISSION_PLAN = "core:protocol.create";

const HOUR = 3600;
/** How many polls one account can start in an hour, because each one sends mails. */
const CREATE_LIMIT = { limit: 20, windowSeconds: HOUR };
/** How many people can come to one poll through its shared link in an hour. */
const JOIN_LIMIT = { limit: 100, windowSeconds: HOUR };
/** How long the meetings plugin has to invite its people, before everybody else of the poll gets a mail. */
const INVITED_AFTER = { minutes: 2 };

export default defineServer({
	manifest,
	actions: declared,
	pages: {
		"/": { load: "list", initial: "list" },
		"/poll": { load: "poll" },
		"/answer": { load: "linked" },
	},
	setup: (ctx) => {
		const now = () => Temporal.Now.instant();
		const stamp = () => now().toString({ smallestUnit: "millisecond" });
		// Required dependencies: they run whenever this plugin does.
		const people = () => ctx.plugins.get("builtin:people")!;
		const engine = () => ctx.plugins.get("tingbok:ballots")!;
		const calendar = () => ctx.plugins.get("builtin:calendar");

		const pollId = v.string();
		const started = ctx.events.define("poll.started", v.object({ pollId }));
		const ended = ctx.events.define(
			"poll.ended",
			v.object({ pollId, byDeadline: v.boolean() }),
		);
		const decided = ctx.events.define(
			"poll.decided",
			v.object({ pollId, protocolId: v.optional(v.string()) }),
		);

		const polling = createPolling(ctx, { now, ended });
		const reading = createReading(ctx, now);
		const mails = createMails(ctx);
		registerDatasets(ctx.datasets);

		// -- What happens by itself --------------------------------------------------------------------------

		ctx.jobs.define<{ id: string }>("end", async ({ id }) => {
			await ctx.db.transaction((tx) =>
				polling.end(tx, id, { byDeadline: true }),
			);
		});
		ctx.jobs.define<{ id: string }>("remind", async ({ id }) => {
			const row = await pollById(ctx.db, id);
			if (row === undefined || isOver(row, now())) return;
			await mails.send("reminder", row, (one) => reading.isWaiting(row, one));
		});
		/** Tells those of the poll whom the meeting did not invite. */
		ctx.jobs.define<{ id: string; protocolId: string }>(
			"tell",
			async ({ id, protocolId }) => {
				const row = await pollById(ctx.db, id);
				if (row === undefined) return;
				const replies =
					(await ctx.plugins.get("builtin:meetings")?.repliesOf(protocolId)) ??
					[];
				const invited = new Set(replies.map(({ personId }) => personId));
				await mails.send(
					"chosen",
					row,
					({ personId }) => personId === null || !invited.has(personId),
				);
			},
		);

		ctx.hooks.after("tingbok:polls/poll.started", async ({ pollId: id }) => {
			await ctx.db.transaction((tx) => polling.launch(tx, id));
			const row = await pollById(ctx.db, id);
			if (row === undefined || isOver(row, now())) return;
			const { deadline, timeZone } = row;
			if (deadline !== null) {
				const due = instantOf(deadline, timeZone);
				await ctx.jobs.enqueue("end", { id }, { key: id, startAfter: due });
				const at = remindAt(deadline, timeZone);
				if (Temporal.Instant.compare(at, now()) > 0) {
					await ctx.jobs.enqueue("remind", { id }, { key: id, startAfter: at });
				}
			}
			await mails.send("invited", row);
		});

		ctx.hooks.after(
			"tingbok:polls/poll.ended",
			async ({ pollId: id, byDeadline }) => {
				await ctx.jobs.cancel("end", { key: id });
				await ctx.jobs.cancel("remind", { key: id });
				const row = await pollById(ctx.db, id);
				if (row === undefined) return;
				if (byDeadline) await mails.tellOrganiser(row);
				if (row.kind === "question") await mails.send("over", row);
			},
		);

		ctx.hooks.after(
			"tingbok:polls/poll.decided",
			async ({ pollId: id, protocolId }) => {
				if (protocolId !== undefined) {
					await ctx.jobs.enqueue(
						"tell",
						{ id, protocolId },
						{ key: id, startAfter: now().add(INVITED_AFTER) },
					);
					return;
				}
				const row = await pollById(ctx.db, id);
				// The calendar writes to everybody whom an event invites.
				if (row?.outcome?.as === "note") await mails.send("chosen", row);
			},
		);

		ctx.hooks.after(
			"builtin:people/person.merged",
			async ({ fromPersonId, intoPersonId }) => {
				await ctx.db.transaction(async (tx) => {
					const twice = await tx
						.select()
						.from(participant)
						.where(eq(participant.personId, fromPersonId));
					for (const row of twice) {
						const [other] = await tx
							.select()
							.from(participant)
							.where(
								and(
									eq(participant.pollId, row.pollId),
									eq(participant.personId, intoPersonId),
								),
							);
						// Both were asked in the same poll: the one who answered stays.
						const goes =
							other !== undefined &&
							(other.answers === null && row.answers !== null ? other : row);
						if (goes) {
							await tx.delete(participant).where(eq(participant.id, goes.id));
						}
						await tx
							.update(participant)
							.set({ personId: intoPersonId })
							.where(eq(participant.id, row.id));
					}
				});
			},
		);
		ctx.hooks.after("builtin:people/person.forgotten", async ({ personId }) => {
			await ctx.db
				.delete(participant)
				.where(eq(participant.personId, personId));
		});
		// Nobody could run or end these polls any more.
		ctx.hooks.after("user.deleted", async ({ userId }) => {
			await ctx.db.transaction(async (tx) => {
				const rows = await tx
					.select()
					.from(poll)
					.where(eq(poll.ownerId, userId))
					.for("update");
				for (const row of rows) await polling.remove(tx, row);
			});
		});

		// -- Reading -----------------------------------------------------------------------------------------

		const USED_TOPIC = "used";
		const mayCreate = () =>
			ctx.permissions.allows({ permission: PERMISSION_CREATE });
		// In the navigation for whoever may start a poll, and for everybody once there is one.
		ctx.availability.define(
			"used",
			async ({ kind }) =>
				kind === "user" &&
				((await mayCreate()) ||
					(await ctx.cache.cached(
						"used",
						async () => {
							const [found] = await ctx.db
								.select({ id: poll.id })
								.from(poll)
								.limit(1);
							return found !== undefined;
						},
						{ invalidatedBy: USED_TOPIC },
					))),
		);

		ctx.actions.define("list", {
			...declared.list,
			permission: PERMISSION_READ,
			handler: async (_input, { db }) => ({
				...(await reading.listed(db)),
				mayCreate: await mayCreate(),
			}),
		});

		/** Opens or ends a poll that is due, when somebody looks before the event or the job of it arrived. */
		const caughtUp = async (db: PluginDb, row: Poll): Promise<Poll> => {
			if (row.endedAt !== null) return row;
			if (isOver(row, now())) {
				await ctx.asSystem(() => polling.end(db, row.id, { byDeadline: true }));
			} else if (row.anonymous && row.ballotId === null) {
				await ctx.asSystem(() => polling.launch(db, row.id));
			} else {
				return row;
			}
			return (await pollById(db, row.id))!;
		};

		ctx.actions.define("poll", {
			...declared.poll,
			permission: PERMISSION_READ,
			handler: async ({ id = "" }, { db }) => {
				const row = await pollById(db, id);
				const reader = row && (await reading.readerOf(db, row));
				return reader === undefined
					? {}
					: {
							poll: await reading.viewOf(db, await caughtUp(db, row!), reader),
						};
			},
		});

		ctx.actions.define("linked", {
			...declared.linked,
			permission: PERMISSION_ANSWER,
			handler: async ({ token = "" }, { db }) => {
				const found = await ofToken(db, token);
				if (found === undefined) return {};
				const { own } = found;
				return {
					poll: await reading.viewOf(db, await caughtUp(db, found.row), {
						mine: false,
						own,
						joining: own === undefined,
					}),
				};
			},
		});

		// -- Answering ---------------------------------------------------------------------------------------

		/** Who answers in which poll. The poll stays as it is until the transaction ends. */
		const answering = async (
			db: PluginDb,
			input: { id?: string | undefined; token?: string | undefined },
		): Promise<{ own: Participant; row: Poll } | undefined> => {
			const own =
				input.token !== undefined
					? (await ofToken(db, input.token))?.own
					: input.id !== undefined
						? await reading.takesPart(db, input.id)
						: undefined;
			const row = own && (await lock(db, own.pollId, "share"));
			return row && { own, row };
		};

		ctx.actions.define("answer", {
			...declared.answer,
			permission: PERMISSION_ANSWER,
			handler: async ({ answers: given, ...who }, { db }) => {
				const found = await answering(db, who);
				// The votes of an anonymous poll never come here.
				if (found === undefined || found.row.anonymous) {
					return { problem: "gone" as const };
				}
				if (isOver(found.row, now())) return { problem: "over" as const };
				const answers = answersOf(found.row, given);
				if (answers === undefined) return { problem: "incomplete" as const };
				await db
					.update(participant)
					.set({ answers })
					.where(eq(participant.id, found.own.id));
				return {};
			},
		});

		ctx.actions.define("join", {
			...declared.join,
			permission: PERMISSION_ANSWER,
			handler: async ({ token, name, answers: given }, { db }) => {
				const found = await ofToken(db, token);
				if (found === undefined || found.own !== undefined) {
					return { problem: "gone" as const };
				}
				if (name === "") return { problem: "name" as const };
				const { allowed } = await ctx.rateLimit.consume({
					key: `join:${found.row.id}`,
					...JOIN_LIMIT,
				});
				if (!allowed) return { problem: "too-many" as const };
				// One after the other, so that the poll does not take more people than it can.
				const row = await lock(db, found.row.id);
				if (row?.tokenHash !== found.row.tokenHash) {
					return { problem: "gone" as const };
				}
				if (isOver(row, now())) return { problem: "over" as const };
				const answers = answersOf(row, given);
				if (answers === undefined) return { problem: "incomplete" as const };
				const [taken] = await db
					.select({ people: count() })
					.from(participant)
					.where(eq(participant.pollId, row.id));
				if (taken!.people >= PEOPLE_MAX) return { problem: "full" as const };
				const id = crypto.randomUUID();
				const { plain, stored } = newToken(ctx.secrets, id);
				await db.insert(participant).values({
					id,
					pollId: row.id,
					name,
					viaLink: true,
					answers,
					...stored,
				});
				return { token: plain };
			},
		});

		ctx.actions.define("papers", {
			...declared.papers,
			permission: PERMISSION_ANSWER,
			handler: async ({ blinded, ...who }, { db }) => {
				const found = await answering(db, who);
				if (found === undefined) return { outcome: "not-a-voter" };
				const { ballotId } = found.row;
				if (ballotId === null || isOver(found.row, now())) {
					return { outcome: "closed" };
				}
				return ctx.asSystem(() =>
					engine().issue({ ballotId, personId: found.own.id, blinded }),
				);
			},
		});

		// -- Running a poll ----------------------------------------------------------------------------------

		/** A poll of the caller, locked until the transaction ends. */
		const mine = async (
			db: PluginDb,
			id: string,
		): Promise<Poll | undefined> => {
			const row = await lock(db, id);
			return row !== undefined && reading.isMine(row) ? row : undefined;
		};
		const zone = (userId: string) => ctx.time.getTimezone({ userId });
		const mailWorks = async () =>
			(await ctx.asSystem(async () =>
				ctx.plugins.get("builtin:mail")?.isConfigured(),
			)) === true;

		ctx.actions.define("form", {
			...declared.form,
			permission: PERMISSION_CREATE,
			handler: async (_input, { actor }) => {
				const personId = await reading.ownPerson();
				const person =
					personId === undefined
						? undefined
						: await people().getPerson({ personId });
				return {
					timeZone: await zone(actor.id!),
					mail: await mailWorks(),
					...(person === undefined
						? {}
						: {
								self: {
									value: `person:${person.personId}`,
									label: person.displayName,
								},
							}),
				};
			},
		});

		ctx.actions.define("create", {
			...declared.create,
			permission: PERMISSION_CREATE,
			handler: async (input, { db, actor }) => {
				const { kind, title, body, anonymous, deadline } = input;
				if (title === "") return { problem: "title" as const };
				const timeZone = await zone(actor.id!);
				const found = optionsOf(
					kind,
					input.options.map(({ label, start, end }) => ({
						...(label === undefined ? {} : { label }),
						...(start === undefined ? {} : { start }),
						...(end === undefined ? {} : { end }),
					})),
					{ now: now(), timeZone },
				);
				if ("problem" in found) return found;
				if (
					deadline !== undefined &&
					(wallTime(deadline) === undefined ||
						Temporal.Instant.compare(instantOf(deadline, timeZone), now()) <= 0)
				) {
					return { problem: "deadline" as const };
				}
				const asked = await askedOf(ctx, input);
				if ("problem" in asked) return asked;
				// A question that is anonymous has one answer, no names and no link for everybody.
				const isAnonymous = kind === "question" && anonymous;
				const hasLink = input.link && !isAnonymous;
				if (asked.participants.length === 0 && !hasLink) {
					return { problem: "nobody" as const };
				}
				const { allowed } = await ctx.rateLimit.consume({
					key: `create:${actor.id!}`,
					...CREATE_LIMIT,
				});
				if (!allowed) return { problem: "too-many-polls" as const };
				const id = crypto.randomUUID();
				await db.insert(poll).values({
					id,
					kind,
					title,
					body,
					ownerId: actor.id!,
					options: found.options,
					timeZone,
					anonymous: isAnonymous,
					multiple: kind === "question" && !isAnonymous && input.multiple,
					open: !isAnonymous && input.open,
					deadline: deadline ?? null,
					createdAt: stamp(),
					...(hasLink ? newToken(ctx.secrets, id).stored : {}),
				});
				if (asked.participants.length > 0) {
					await db
						.insert(participant)
						.values(asked.participants.map((one) => ({ ...one, pollId: id })));
				}
				await started.emit(db, { pollId: id });
				await ctx.cache.invalidate(db, USED_TOPIC);
				await ctx.audit.write(db, {
					action: "poll.started",
					subject: id,
					data: { kind, people: asked.participants.length, link: hasLink },
				});
				return { id };
			},
		});

		ctx.actions.define("link", {
			...declared.link,
			permission: PERMISSION_CREATE,
			handler: async ({ id, on }, { db }) => {
				const row = await mine(db, id);
				if (row === undefined || row.anonymous || isOver(row, now())) {
					return { done: false };
				}
				await db
					.update(poll)
					.set(
						on
							? newToken(ctx.secrets, id).stored
							: { token: null, tokenHash: null },
					)
					.where(eq(poll.id, id));
				return { done: true };
			},
		});

		ctx.actions.define("removePerson", {
			...declared.removePerson,
			permission: PERMISSION_CREATE,
			handler: async ({ id, person }, { db }) => {
				const row = await mine(db, id);
				if (row === undefined) return { done: false };
				const removed = await db
					.delete(participant)
					.where(
						and(
							eq(participant.id, person),
							eq(participant.pollId, id),
							eq(participant.viaLink, true),
						),
					)
					.returning({ id: participant.id });
				return { done: removed.length > 0 };
			},
		});

		ctx.actions.define("end", {
			...declared.end,
			permission: PERMISSION_CREATE,
			handler: async ({ id }, { db }) => {
				if ((await mine(db, id)) === undefined) return { done: false };
				return {
					done: await ctx.asSystem(() =>
						polling.end(db, id, { byDeadline: false }),
					),
				};
			},
		});

		ctx.actions.define("remove", {
			...declared.remove,
			permission: PERMISSION_CREATE,
			handler: async ({ id }, { db }) => {
				const row = await mine(db, id);
				if (row === undefined) return { done: false };
				await ctx.asSystem(() => polling.remove(db, row));
				await ctx.audit.write(db, { action: "poll.removed", subject: id });
				return { done: true };
			},
		});

		/** The meeting types the caller may plan protocols of. */
		const plannable = async () => {
			const types: { value: string; label: string }[] = [];
			for (const { id: typeId, name } of await ctx.types.readable()) {
				const allowed = await ctx.permissions.allows({
					permission: PERMISSION_PLAN,
					resource: { typeId },
				});
				if (allowed) types.push({ value: typeId, label: name });
			}
			return types;
		};

		ctx.actions.define("targets", {
			...declared.targets,
			permission: PERMISSION_CREATE,
			handler: async () => ({
				types: await plannable(),
				calendar: calendar() !== undefined,
				mail: await mailWorks(),
			}),
		});

		/** Makes a calendar event of a date and invites everybody whose person or address is known. */
		const createEvent = async (
			db: PluginDb,
			row: Poll,
			{ start, end }: PollOption,
			{ calendarId, userId }: { calendarId: string; userId: string },
		) => {
			const own = await zone(userId);
			const asked = await db
				.select()
				.from(participant)
				.where(
					and(eq(participant.pollId, row.id), eq(participant.viaLink, false)),
				);
			const { sourceKey } = await calendar()!.createEvent(
				{
					calendarId,
					title: row.title,
					start: inZone(start!, row.timeZone, own),
					...(end === undefined ? {} : { end: inZone(end, row.timeZone, own) }),
					...(row.body === "" ? {} : { description: row.body }),
					attendees: asked.map(({ personId, address, name }) =>
						personId === null
							? { address: address!, ...(name === null ? {} : { name }) }
							: { personId },
					),
				},
				{ userId },
			);
			return sourceKey;
		};

		ctx.actions.define("decide", {
			...declared.decide,
			permission: PERMISSION_CREATE,
			handler: async (
				{ id, option: optionId, as, typeId, calendarId },
				{ db, actor },
			) => {
				const row = await mine(db, id);
				if (row?.kind !== "dates") return { problem: "gone" as const };
				if (row.chosen !== null) return { problem: "decided" as const };
				const option = row.options.find((entry) => entry.id === optionId);
				if (option === undefined) return { problem: "option" as const };
				const outcome: Outcome = { as };
				if (
					as === "meeting" &&
					!(await plannable()).some(({ value }) => value === typeId)
				) {
					return { problem: "type" as const };
				}
				if (
					as === "event" &&
					(calendar() === undefined || calendarId === undefined)
				) {
					return { problem: "calendar" as const };
				}
				await ctx.asSystem(() => polling.end(db, id, { byDeadline: false }));
				if (as === "meeting") {
					const date = inZone(
						option.start!,
						row.timeZone,
						await ctx.time.getTimezone({ typeId: typeId! }),
					);
					// Creates it once, also when this is tried again after a failure.
					const created = await ctx.protocols.create({
						typeId: typeId!,
						originKey: `tingbok:polls/${id}`,
						date,
						agenda: [],
					});
					outcome.protocolId = created.protocolId;
				}
				if (as === "event") {
					outcome.event = await createEvent(db, row, option, {
						calendarId: calendarId!,
						userId: actor.id!,
					});
				}
				await db
					.update(poll)
					.set({ chosen: optionId, outcome })
					.where(eq(poll.id, id));
				const { protocolId } = outcome;
				await decided.emit(db, {
					pollId: id,
					...(protocolId === undefined ? {} : { protocolId }),
				});
				await ctx.audit.write(db, {
					action: "poll.decided",
					subject: id,
					data: {
						as,
						...(protocolId === undefined ? {} : { protocolId }),
					},
				});
				return {};
			},
		});
	},
});
