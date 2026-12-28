import { defineServer, HookAbort, type PluginDb } from "@tingbok/plugin-sdk";
import type {} from "@tingbok/plugin-sdk/builtin/meetings";
import type {} from "@tingbok/plugin-sdk/builtin/motions";
import type {} from "@tingbok/plugin-sdk/builtin/todos";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { asc, eq } from "drizzle-orm";
import * as v from "valibot";
import { declared } from "./actions.ts";
import {
	announce,
	type AnnounceDeps,
	announceRule,
	assignmentNews,
	decisionNews,
	meetingOf,
} from "./announce.ts";
import { m } from "./i18n.gen.js";
import manifest, { ruleConfig, typeSettings } from "./manifest.ts";
import {
	channelsOf,
	newestMessages,
	type NewMessage,
	type QueueDeps,
	queueMessages,
	removeOld,
	sendAgain,
	sendMessage,
} from "./queue.ts";
import { type Channel, channel } from "./schema.ts";
import { addressOf } from "./services.ts";
import { messageText, sayApproved, sayPublished, sayRule } from "./text.ts";
import {
	CHANNELS_MAX,
	type ChatEvent,
	RULE_ACTION,
	type Subscription,
} from "./types.ts";

const PERMISSION = "tingbok:chat.manage";
const PERMISSION_CHOOSE = "tingbok:chat.choose";
const PERMISSION_TYPE = "core:meeting-type.manage";

const LOG_ROWS = 100;

/** Longer than an action takes to commit. */
const AFTER_COMMIT = { seconds: 5 };

/** Binds a sealed address to its channel: copied to another one it does not open. */
const scopeOf = (id: string) => `channel:${id}`;

export default defineServer({
	manifest,
	actions: declared,
	setup: (ctx) => {
		const beforeQueue = ctx.hooks.defineHook(
			"message.before-queue",
			v.object({
				channelId: v.string(),
				occasion: v.string(),
				locale: v.string(),
				text: v.string(),
				protocolId: v.optional(v.string()),
				typeId: v.optional(v.string()),
			}),
		);
		const review = async (message: NewMessage) => {
			try {
				// A `before` point answers with the payload the handlers leave, which the untyped handle does not say.
				const reviewed: unknown = await ctx.hooks.run(
					beforeQueue as never,
					message as never,
				);
				return (reviewed as NewMessage).text;
			} catch (error) {
				if (error instanceof HookAbort) return undefined;
				throw error;
			}
		};

		const now = () => Temporal.Now.instant();
		// An action passes the connection of its transaction: a second one from the small pool might never come. Its
		// jobs start a little later, because before the commit they would find nothing to send.
		const queueDeps = (db: PluginDb = ctx.db): QueueDeps => ({
			db,
			now,
			newId: () => crypto.randomUUID(),
			http: ctx.http,
			open: ({ id, kind, address, tag }) => ({
				kind,
				address: ctx.secrets.open(address, scopeOf(id)),
				tag,
			}),
			enqueue: (id, at) =>
				ctx.jobs.enqueue(
					"send",
					{ id },
					{
						key: `${id}:${at.epochMilliseconds}`,
						startAfter: db === ctx.db ? at : at.add(AFTER_COMMIT),
					},
				),
			review,
		});
		ctx.jobs.define<{ id: string }>("send", ({ id }) =>
			sendMessage(queueDeps(), id),
		);

		// One run a day, queued by the first message of the day. The run queues none itself: without messages there is
		// nothing new to remove.
		const cleanUpLater = async () => {
			const day = now().toZonedDateTimeISO("UTC").toPlainDate();
			await ctx.jobs.enqueue(
				"clean-up",
				{},
				{
					key: `clean-up:${day.toString()}`,
					startAfter: day
						.add({ days: 1 })
						.toZonedDateTime({ timeZone: "UTC", plainTime: "03:40" })
						.toInstant(),
				},
			);
		};
		ctx.jobs.define("clean-up", () => removeOld(queueDeps()));

		const subscriptions = async (typeId: string): Promise<Subscription[]> => {
			const { announcements } = v.parse(
				typeSettings,
				await ctx.settings.type(typeId).get(),
			);
			const found = new Map<string, ChatEvent[]>();
			for (const { channel: id, event } of announcements) {
				found.set(id, [...(found.get(id) ?? []), event]);
			}
			return [...found].map(([id, events]) => ({ channel: id, events }));
		};
		const announceDeps: AnnounceDeps = {
			protocols: ctx.protocols,
			timeZone: ctx.time.getTimezone,
			now,
			baseUrl: ctx.config.baseUrl,
			subscriptions,
			channels: (ids) => channelsOf(ctx.db, ids),
			queue: async (occasionKey, messages) => {
				await queueMessages(queueDeps(), occasionKey, messages);
				await cleanUpLater();
			},
		};

		// -- What is announced ----------------------------------------------------------------------------

		ctx.hooks.after("protocol.publish", ({ protocolId }, { id }) =>
			announce(announceDeps, {
				event: "published",
				occasionKey: id,
				protocolId,
				say: sayPublished,
			}),
		);
		ctx.hooks.after(
			"builtin:meetings/protocol.approval-changed",
			async ({ protocolId, state }, { id }) => {
				if (state !== "approved" && state !== "circulation") return;
				await announce(announceDeps, {
					event: "approved",
					occasionKey: id,
					protocolId,
					say: sayApproved,
				});
			},
		);
		ctx.hooks.after(
			"builtin:motions/motion.decided",
			async (decided, { id }) => {
				const motions = ctx.plugins.get("builtin:motions");
				const news = motions && (await decisionNews(motions, decided));
				if (news === undefined) return;
				await announce(announceDeps, {
					event: "motion-decided",
					occasionKey: id,
					...news,
				});
			},
		);
		ctx.hooks.after(
			"builtin:todos/todo.assigned",
			async ({ todoId, added }, { id }) => {
				// Taking somebody off a todo is no assignment.
				if (added.length === 0) return;
				const todos = ctx.plugins.get("builtin:todos");
				const news = todos && (await assignmentNews(todos, todoId));
				if (news === undefined) return;
				await announce(announceDeps, {
					event: "todo-assigned",
					occasionKey: id,
					...news,
				});
			},
		);
		ctx.hooks.after("rule.action", async (run) => {
			if (run.actionId !== RULE_ACTION) return;
			const { channel: chosen, text } = v.parse(ruleConfig, run.config);
			await announceRule(announceDeps, {
				ruleRunId: run.ruleRunId,
				protocolId: run.protocolId,
				channel: chosen,
				say: sayRule(text),
			});
		});

		// -- The administration ---------------------------------------------------------------------------

		const allChannels = (db: PluginDb): Promise<Channel[]> =>
			db.select().from(channel).orderBy(asc(channel.name));
		const choicesOf = async (db: PluginDb) =>
			(await allChannels(db)).map(({ id, name }) => ({ id, name }));

		ctx.actions.define("channels", {
			...declared.channels,
			permission: PERMISSION,
			handler: async (_input, { db }) => ({
				channels: (await allChannels(db)).map(
					({ id, name, kind, tag, locale }) => ({
						id,
						name,
						kind,
						tag,
						locale,
					}),
				),
				languages: [...ctx.languages()],
			}),
		});

		ctx.actions.define("saveChannel", {
			...declared.saveChannel,
			permission: PERMISSION,
			handler: async (form, { db }) => {
				const all = await allChannels(db);
				const stored = all.find(({ id }) => id === form.id);
				if (form.id !== undefined && stored === undefined) {
					return { problem: "gone" as const };
				}
				if (form.id === undefined && all.length >= CHANNELS_MAX) {
					return { problem: "too-many" as const };
				}
				if (form.name === "") return { problem: "name" as const };
				if (all.some(({ id, name }) => name === form.name && id !== form.id)) {
					return { problem: "name-taken" as const };
				}
				if (!ctx.languages().includes(form.locale)) {
					return { problem: "locale" as const };
				}
				const id = stored?.id ?? crypto.randomUUID();
				const address = addressOf(form.kind, form.address);
				// The stored address belongs to its service: another one needs its own.
				const keeps = form.address === "" && form.kind === stored?.kind;
				if (address === undefined && !keeps) {
					return { problem: "address" as const };
				}
				const values = {
					name: form.name,
					kind: form.kind,
					tag: form.kind === "apprise" ? form.tag : "",
					locale: form.locale,
					address:
						address === undefined
							? stored!.address
							: ctx.secrets.seal(address, scopeOf(id)),
				};
				await db
					.insert(channel)
					.values({ id, ...values })
					.onConflictDoUpdate({ target: channel.id, set: values });
				await ctx.audit.write(db, {
					action: stored === undefined ? "channel.created" : "channel.changed",
					subject: id,
					data: {
						name: form.name,
						kind: form.kind,
						newAddress: address !== undefined,
					},
				});
				return {};
			},
		});

		ctx.actions.define("removeChannel", {
			...declared.removeChannel,
			permission: PERMISSION,
			handler: async ({ id }, { db }) => {
				const [removed] = await db
					.delete(channel)
					.where(eq(channel.id, id))
					.returning({ name: channel.name });
				if (removed === undefined) return { removed: false };
				await ctx.audit.write(db, {
					action: "channel.removed",
					subject: id,
					data: removed,
				});
				return { removed: true };
			},
		});

		ctx.actions.define("testChannel", {
			...declared.testChannel,
			permission: PERMISSION,
			handler: async ({ id }, { db }) => {
				const [found] = await channelsOf(db, [id]);
				if (found === undefined) return { queued: false };
				const { locale } = found;
				await queueMessages(queueDeps(db), `test:${crypto.randomUUID()}`, [
					{
						channelId: id,
						occasion: "test",
						locale,
						text: `${m.say_test({}, { locale })}\n${ctx.config.baseUrl}`,
					},
				]);
				await cleanUpLater();
				return { queued: true };
			},
		});

		ctx.actions.define("messages", {
			...declared.messages,
			permission: PERMISSION,
			handler: (_input, { db }) => newestMessages(db, LOG_ROWS),
		});

		ctx.actions.define("sendAgain", {
			...declared.sendAgain,
			permission: PERMISSION,
			handler: async ({ id }, { db }) => ({
				queued: await sendAgain(queueDeps(db), id),
			}),
		});

		// -- The meeting types ----------------------------------------------------------------------------

		/** Whether whoever asks manages any meeting type. */
		const managesOne = async (): Promise<boolean> => {
			for (const { id } of await ctx.types.readable()) {
				const resource = { typeId: id };
				if (
					await ctx.permissions.allows({
						permission: PERMISSION_TYPE,
						resource,
					})
				) {
					return true;
				}
			}
			return false;
		};

		ctx.actions.define("choices", {
			...declared.choices,
			permission: PERMISSION_CHOOSE,
			handler: async (_input, { db }) =>
				(await managesOne()) ? choicesOf(db) : [],
		});

		const available = (): ChatEvent[] => [
			"published",
			...(ctx.plugins.get("builtin:meetings") ? ["approved" as const] : []),
			...(ctx.plugins.get("builtin:motions")
				? ["motion-decided" as const]
				: []),
			...(ctx.plugins.get("builtin:todos") ? ["todo-assigned" as const] : []),
		];

		ctx.actions.define("typeSettings", {
			...declared.typeSettings,
			permission: PERMISSION_TYPE,
			meetingType: "typeId",
			handler: async ({ typeId }, { db }) => {
				const choices = await choicesOf(db);
				const known = new Set(choices.map(({ id }) => id));
				return {
					choices,
					events: available(),
					// A channel that was removed is no longer shown, and the next save drops it.
					channels: (await subscriptions(typeId)).filter((entry) =>
						known.has(entry.channel),
					),
				};
			},
		});

		ctx.actions.define("saveTypeSettings", {
			...declared.saveTypeSettings,
			permission: PERMISSION_TYPE,
			meetingType: "typeId",
			handler: async ({ typeId, channels }, { db }) => {
				const chosen = [...new Set(channels.map((entry) => entry.channel))];
				const known = await channelsOf(db, chosen);
				if (
					chosen.length !== channels.length ||
					known.length !== chosen.length
				) {
					return { saved: false };
				}
				const announcements = channels.flatMap(({ channel: id, events }) =>
					events.map((event) => ({ channel: id, event })),
				);
				await ctx.settings.type(typeId).set({ announcements });
				await ctx.audit.write(db, {
					action: "type-settings.saved",
					subject: typeId,
					data: { announcements },
				});
				return { saved: true };
			},
		});

		ctx.actions.define("previewRule", {
			...declared.previewRule,
			permission: PERMISSION_TYPE,
			meetingType: "typeId",
			handler: async ({ typeId, protocolId, config }, { db }) => {
				const parsed = v.safeParse(ruleConfig, config);
				const [chosen] = parsed.success
					? await channelsOf(db, [parsed.output.channel])
					: [];
				if (!parsed.success || chosen === undefined) {
					return { notice: m.rule_no_channel() };
				}
				const found = await meetingOf(announceDeps, protocolId);
				if (found?.typeId !== typeId) {
					return { notice: m.rule_no_protocol() };
				}
				return {
					title: m.rule_preview_title({ channel: chosen.name }),
					text: messageText(
						found.meeting,
						chosen.locale,
						sayRule(parsed.output.text),
					),
				};
			},
		});
	},
});
