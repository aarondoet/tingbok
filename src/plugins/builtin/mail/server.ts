import { defineServer } from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import * as v from "valibot";
import { m } from "./i18n.gen.js";
import { globalSettings, typeSettings } from "./manifest.ts";
import { DELIVERY_STATES, type DeliveryState } from "./schema.ts";
import {
	fanOutPublication,
	isoOf,
	listDeliveries,
	MailInputError,
	type MailDeps,
	type NewFile,
	nextPurgeDay,
	purgeExpired,
	purgeSlot,
	queueSend,
	retryFailed,
	sendQueued,
} from "./service.ts";
import { smtpSettingsOf, smtpTransport } from "./transport.ts";
import type { MailExports, SendMailInput } from "./types.ts";

const deliveryId = v.pipe(v.string(), v.minLength(1), v.maxLength(64));
const MAX_LOG_ROWS = 200;

/** The administrators' actions: the log, a retry and a test mail. All need `builtin:mail.manage`. */
const PERMISSION = "builtin:mail.manage";

const deliveryView = v.object({
	id: v.string(),
	kind: v.picklist(["publish", "send", "test"]),
	state: v.picklist(DELIVERY_STATES),
	to: v.string(),
	subject: v.string(),
	attempts: v.number(),
	lastError: v.optional(v.string()),
	createdAt: v.string(),
	sentAt: v.optional(v.string()),
	retryable: v.boolean(),
});

const declared = {
	deliveries: {
		input: v.object({
			state: v.optional(v.picklist(DELIVERY_STATES)),
			limit: v.optional(
				v.pipe(
					v.number(),
					v.integer(),
					v.minValue(1),
					v.maxValue(MAX_LOG_ROWS),
				),
				100,
			),
		}),
		output: v.array(deliveryView),
	},
	retry: {
		input: v.object({ deliveryId }),
		output: v.object({
			outcome: v.picklist(["queued", "not-retryable", "not-found"]),
		}),
	},
	testMail: {
		input: v.object({ to: v.pipe(v.string(), v.trim(), v.maxLength(320)) }),
		output: v.object({ deliveryId: v.string(), state: v.string() }),
	},
};

export default defineServer({
	actions: declared,
	setup: (ctx) => {
		const deps = (): MailDeps => ({
			db: ctx.db,
			storage: ctx.storage,
			rateLimit: ctx.rateLimit,
			now: () => Temporal.Now.instant(),
			newId: () => crypto.randomUUID(),
			audit: (tx, entry) => ctx.audit.write(tx, entry),
			// The job's key names the mail and the instant it is due, so a second enqueue of the same
			// send at the same instant is a no-op, and a later retry is a new job.
			enqueue: (id, startAfter) =>
				ctx.jobs.enqueue(
					"send",
					{ deliveryId: id },
					{ key: `send:${id}:${isoOf(startAfter)}`, startAfter },
				),
			smtp: async () =>
				smtpSettingsOf(
					v.parse(globalSettings, await ctx.settings.global.get()).smtp,
				),
			transport: (settings) => smtpTransport(settings),
			global: async () => {
				const settings = v.parse(
					globalSettings,
					await ctx.settings.global.get(),
				);
				return {
					sendsPerMinute: settings.sendsPerMinute,
					deliveryLogRetentionDays: settings.deliveryLogRetentionDays,
				};
			},
			typeConfig: async (typeId) => {
				const settings = v.parse(
					typeSettings,
					await ctx.settings.type(typeId).get(),
				);
				return {
					recipients: settings.recipients,
					dryRun: settings.dryRun,
					templates: settings.templates,
				};
			},
			protocols: ctx.protocols,
			people: () => ctx.plugins.get("builtin:people"),
		});

		// A publication mails its recipients. The `after` handler runs at least once; the keys make a repeat a no-op.
		ctx.hooks.after("protocol.publish", async ({ protocolId, typeId }) => {
			await ensurePurge();
			await fanOutPublication(deps(), { protocolId, typeId });
		});

		ctx.jobs.define<{ deliveryId: string }>("send", ({ deliveryId: id }) =>
			sendQueued(deps(), id),
		);

		// The daily purge: each run queues the next day's run. Setup does not queue it (the snapshot of the API runs
		// setup without a database); the first mail that is written queues the run that is due, and the key of a
		// day's run makes every later call a no-op while it is pending.
		const schedulePurge = (day: Temporal.PlainDate) =>
			ctx.jobs.enqueue(
				"purge",
				{ day: day.toString() },
				{ key: `purge:${day.toString()}`, startAfter: purgeSlot(day) },
			);
		ctx.jobs.define<{ day: string }>("purge", async ({ day }) => {
			await purgeExpired(deps());
			await schedulePurge(Temporal.PlainDate.from(day).add({ days: 1 }));
		});
		const ensurePurge = () => schedulePurge(nextPurgeDay(deps().now()));

		ctx.actions.define("deliveries", {
			...declared.deliveries,
			permission: PERMISSION,
			handler: async (input) =>
				listDeliveries(deps(), {
					...(input.state !== undefined
						? { state: input.state as DeliveryState }
						: {}),
					limit: input.limit,
				}),
		});

		ctx.actions.define("retry", {
			...declared.retry,
			permission: PERMISSION,
			handler: async (input, { actor }) => ({
				outcome: await retryFailed(deps(), input.deliveryId, actor.id),
			}),
		});

		ctx.actions.define("testMail", {
			...declared.testMail,
			permission: PERMISSION,
			handler: async (input, { actor }) => {
				await ensurePurge();
				const queued = await queueSend(deps(), {
					kind: "test",
					idempotencyKey: `test:${crypto.randomUUID()}`,
					to: input.to,
					subject: m.test_subject(),
					text: m.test_body(),
					...(actor.id !== undefined ? { requestedBy: actor.id } : {}),
				});
				return { deliveryId: queued.deliveryId, state: queued.state };
			},
		});

		// The library API: another plugin sends through it, with a key it names.
		const api: MailExports = {
			sendMail: async (input: SendMailInput) => {
				await ensurePurge();
				if (
					input.idempotencyKey.trim() === "" ||
					input.idempotencyKey.length > 200
				) {
					throw new MailInputError(
						"The idempotency key is 1 to 200 characters",
					);
				}
				const files: NewFile[] = (input.attachments ?? []).map((file) => ({
					filename: file.filename,
					content: file.content,
					contentType: file.contentType ?? "application/octet-stream",
				}));
				const queued = await queueSend(deps(), {
					kind: "send",
					idempotencyKey: `send:${input.idempotencyKey}`,
					to: input.to,
					subject: input.subject,
					...(input.text !== undefined ? { text: input.text } : {}),
					...(input.html !== undefined ? { html: input.html } : {}),
					files,
					...(input.locale !== undefined ? { locale: input.locale } : {}),
				});
				return {
					deliveryId: queued.deliveryId,
					state: queued.state,
					duplicate: queued.duplicate,
				};
			},
		};
		return api;
	},
});
